"""A group id is stored only when the job already carries one."""

import heapq
import importlib.util
import json
from pathlib import Path
import sqlite3
import sys
import threading
from types import ModuleType, SimpleNamespace
from unittest.mock import Mock

import pytest

from src.comfyui_queue_manager import qm_db
from src.comfyui_queue_manager.batch_group import clean_group_id, submission_group_id

GROUP = "11111111-1111-4111-8111-111111111111"
OTHER = "22222222-2222-4222-8222-222222222222"


def job(number, group=None, where="workflow", create_time=None):
    workflow = {"id": "studio-still", "workflow_name": "Studio still", "nodes": []}
    extra = {"extra_pnginfo": {"workflow": workflow}, "create_time": create_time if create_time is not None else 1_000_000 + number}
    if group is not None and where == "workflow":
        workflow["queue_manager_group"] = group
    if group is not None and where == "extra":
        extra["queue_manager_group"] = group
    return [number, f"{number:08d}-job", {}, extra, ["1"]]


def test_missing_signal_stays_ungrouped():
    lone = job(1)
    lone[3]["create_time"] = 1_700_000_000_100
    neighbour = job(2)
    neighbour[3]["create_time"] = lone[3]["create_time"] + 120
    assert submission_group_id(lone) is None
    assert submission_group_id(neighbour) is None
    assert submission_group_id(job(3, group=3)) is None
    assert submission_group_id(job(4, group="not-a-uuid")) is None
    assert submission_group_id(job(5, group="")) is None
    assert clean_group_id(GROUP.upper()) == GROUP


def test_explicit_id_is_kept():
    assert submission_group_id(job(1, GROUP)) == GROUP
    assert submission_group_id(job(2, GROUP, where="extra")) == GROUP
    assert submission_group_id(job(3, OTHER)) == OTHER


@pytest.fixture
def group_queue(monkeypatch):
    for name, attributes in {
        "execution": {"PromptQueue": type("PromptQueue", (), {})},
        "server": {"PromptServer": type("PromptServer", (), {})},
        "folder_paths": {},
    }.items():
        module = ModuleType(name)
        module.__dict__.update(attributes)
        monkeypatch.setitem(sys.modules, name, module)
    path = Path(__file__).parents[1] / "src/comfyui_queue_manager/qm_queue.py"
    spec = importlib.util.spec_from_file_location("src.comfyui_queue_manager._batch_group_test", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    with sqlite3.connect(":memory:") as conn:
        conn.row_factory = sqlite3.Row
        monkeypatch.setattr(qm_db, "get_conn", lambda: conn)
        monkeypatch.setattr(module, "get_conn", lambda: conn)
        qm_db.init_schema()
        queue = module.QM_Queue.__new__(module.QM_Queue)
        queue.paused = False
        queue.takeover_client = None
        queue.restored = True
        native = SimpleNamespace(mutex=threading.RLock(), queue=[], currently_running={}, task_counter=1)
        native.not_empty = threading.Condition(native.mutex)
        queue.native_queue = native
        queue.pause_lock = threading.Condition(native.mutex)
        queue.original_put = Mock(side_effect=lambda item: heapq.heappush(native.queue, item))
        module.PromptServer.instance = SimpleNamespace(
            send_sync=Mock(), queue_updated=Mock(), prompt_queue=native, number=100
        )
        yield queue


def stored_groups():
    return [row["group_id"] for row in qm_db.read_query("SELECT group_id FROM queue ORDER BY number")]


def test_queue_put_records_only_an_existing_id(group_queue):
    group_queue.queue_put(job(1, GROUP, create_time=5_000))
    group_queue.queue_put(job(2, GROUP, create_time=5_100))
    group_queue.queue_put(job(3, create_time=5_180))
    group_queue.queue_put(job(4, where="extra", group="batch-3", create_time=5_200))
    assert stored_groups() == [GROUP, GROUP, None, None]

    marks = group_queue.batch_group_map()
    labels = {mark["label"] for mark in marks.values()}
    assert labels == {GROUP[:4]}
    assert len(marks) == 2

    qm_db.write_query("UPDATE queue SET status = 2 WHERE number = 1")
    qm_db.write_query("UPDATE queue SET status = 3 WHERE number = 2")
    archived = group_queue.batch_group_map()
    assert len(archived) == 1
    assert next(iter(archived.values()))["label"] == GROUP[:4]


def test_running_row_keeps_its_database_id(group_queue):
    item = job(7, GROUP)
    group_queue.queue_put(item)
    row_id = qm_db.read_single("SELECT id FROM queue WHERE prompt_id = ?", (item[1],))["id"]
    running = group_queue._attach_running_ids([item])
    assert running[0][3]["db_id"] == row_id
    assert running[0] is not item
    assert "db_id" not in item[3]
