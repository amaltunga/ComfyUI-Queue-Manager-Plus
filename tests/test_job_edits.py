"""An edit is remembered as a change, and the same change can be applied to similar queued jobs."""

import copy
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
from src.comfyui_queue_manager.job_edits import apply_change, clean_change, diff_graphs, fits, is_edited, record_edits, snapshot
from src.comfyui_queue_manager.job_fields import apply_job_fields, read_job_fields

OLD = "a red bicycle on a grey studio floor"
NEW = "a yellow bicycle on a grey studio floor"


def job(number, prompt=OLD, seed=11, duration=4, workflow="studio-still"):
    nodes = [
        {"id": 3, "type": "CLIPTextEncode", "title": "Positive", "widgets_values": [prompt]},
        {"id": 4, "type": "CLIPTextEncode", "title": "Negative", "widgets_values": ["blurry"]},
        {"id": 5, "type": "KSampler", "inputs": [{"name": "seed", "widget": {"name": "seed"}}], "widgets_values": [seed, "fixed"]},
        {"id": 7, "type": "PrimitiveFloat", "title": "Float (Duration)", "widgets_values": [duration]},
    ]
    graph = {
        "3": {"class_type": "CLIPTextEncode", "inputs": {"text": prompt}},
        "4": {"class_type": "CLIPTextEncode", "inputs": {"text": "blurry"}},
        "5": {"class_type": "KSampler", "inputs": {"seed": seed, "positive": ["3", 0], "negative": ["4", 0]}},
        "7": {"class_type": "PrimitiveFloat", "inputs": {"value": duration}},
    }
    extra = {"extra_pnginfo": {"workflow": {"id": workflow, "workflow_name": "Studio still", "nodes": nodes}}}
    return [number, f"{number:08d}-job", graph, extra, ["5"], {}]


def test_diff_finds_only_changed_plain_inputs():
    item = job(1)
    before = snapshot(item)
    apply_job_fields(item, prompt=NEW, duration=5)
    item[2]["5"]["inputs"]["seed"] = 12
    item[2]["5"]["positive"] = ["4", 0]
    changes = diff_graphs(before, item[2])
    assert changes == [
        {"node_id": "3", "input": "text", "from": OLD, "to": NEW},
        {"node_id": "5", "input": "seed", "from": 11, "to": 12},
        {"node_id": "7", "input": "value", "from": 4, "to": 5.0},
    ]
    assert diff_graphs(before, before) == []


def test_diff_ignores_equal_numbers_and_keeps_bools_apart():
    assert diff_graphs({"1": {"inputs": {"a": 4}}}, {"1": {"inputs": {"a": 4.0}}}) == []
    assert diff_graphs({"1": {"inputs": {"a": 1}}}, {"1": {"inputs": {"a": True}}}) != []


def test_fits_needs_same_node_input_and_value():
    change = {"node_id": "3", "input": "text", "from": OLD, "to": NEW}
    assert fits(job(1), change)
    assert not fits(job(2, prompt="a blue kettle"), change)
    assert not fits(job(3), {**change, "node_id": "99"})
    assert not fits(job(4), {**change, "input": "nothing"})
    linked = job(5)
    linked[2]["3"]["inputs"]["text"] = ["4", 0]
    assert not fits(linked, change)


def test_clean_change_rejects_bad_input():
    good = {"node_id": 3, "input": "text", "from": "a", "to": "b", "extra": "dropped"}
    assert clean_change(good) == {"node_id": "3", "input": "text", "from": "a", "to": "b"}
    for bad in (None, {}, {**good, "input": ""}, {**good, "to": ["3", 0]}, {**good, "from": "b"}, {**good, "node_id": True}):
        with pytest.raises(ValueError):
            clean_change(bad)
    with pytest.raises(ValueError):
        clean_change({**good, "to": "x" * 20001})


def test_edited_until_reverted_to_the_original():
    item = job(1)
    first = snapshot(item)
    apply_job_fields(item, prompt=NEW)
    record_edits(item, diff_graphs(first, item[2]))
    assert is_edited(item)

    second = snapshot(item)
    apply_job_fields(item, prompt="a green bicycle")
    record_edits(item, diff_graphs(second, item[2]))
    assert is_edited(item)
    assert item[3]["queue_manager"]["edits"] == [{"node_id": "3", "input": "text", "original": OLD}]

    third = snapshot(item)
    apply_job_fields(item, prompt=OLD)
    record_edits(item, diff_graphs(third, item[2]))
    assert not is_edited(item)
    assert "queue_manager" not in item[3]


def test_apply_change_touches_only_that_input_and_mirrors_the_workflow():
    target = job(1, seed=11)
    expected = copy.deepcopy(target)
    change = {"node_id": "5", "input": "seed", "from": 11, "to": 99}
    apply_change(target, change)
    assert target[2]["5"]["inputs"]["seed"] == 99
    assert target[3]["extra_pnginfo"]["workflow"]["nodes"][2]["widgets_values"] == [99, "fixed"]
    assert is_edited(target)

    expected[2]["5"]["inputs"]["seed"] = 99
    expected[3]["extra_pnginfo"]["workflow"]["nodes"][2]["widgets_values"][0] = 99
    expected[3]["queue_manager"] = {"edits": [{"node_id": "5", "input": "seed", "original": 11}]}
    assert target == expected

    apply_change(target, change, undo=True)
    assert target == job(1, seed=11)


def test_prompt_change_from_the_editor_applies_to_a_twin():
    source, twin = job(1), job(2, seed=42)
    before = snapshot(source)
    apply_job_fields(source, prompt=NEW)
    (change,) = diff_graphs(before, source[2])
    apply_change(twin, change)
    assert read_job_fields(twin)["prompt"] == NEW
    assert twin[2]["5"]["inputs"]["seed"] == 42
    assert twin[2]["4"]["inputs"]["text"] == "blurry"


@pytest.fixture
def edit_queue(monkeypatch):
    for name, attributes in {
        "execution": {"PromptQueue": type("PromptQueue", (), {})},
        "server": {"PromptServer": type("PromptServer", (), {})},
        "folder_paths": {},
    }.items():
        module = ModuleType(name)
        module.__dict__.update(attributes)
        monkeypatch.setitem(sys.modules, name, module)
    path = Path(__file__).parents[1] / "src/comfyui_queue_manager/qm_queue.py"
    spec = importlib.util.spec_from_file_location("src.comfyui_queue_manager._job_edits_test", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    with sqlite3.connect(":memory:") as conn:
        conn.row_factory = sqlite3.Row
        monkeypatch.setattr(qm_db, "get_conn", lambda: conn)
        monkeypatch.setattr(module, "get_conn", lambda: conn)
        qm_db.init_schema()
        queue = module.QM_Queue.__new__(module.QM_Queue)
        queue.takeover_client = None
        native = SimpleNamespace(mutex=threading.RLock(), queue=[], currently_running={})
        native.not_empty = threading.Condition(native.mutex)
        queue.native_queue = native
        module.PromptServer.instance = SimpleNamespace(send_sync=Mock(), queue_updated=Mock(), prompt_queue=native, number=100)
        yield queue


def add(item, status=0):
    workflow = item[3]["extra_pnginfo"]["workflow"]
    qm_db.write_query(
        "INSERT INTO queue (prompt_id, number, name, workflow_id, prompt, status) VALUES (?, ?, ?, ?, ?, ?)",
        (item[1], item[0], f"Job {item[0]}", workflow["id"], json.dumps(item), status),
    )
    return qm_db.read_single("SELECT id FROM queue WHERE prompt_id = ?", (item[1],))[0]


def stored(db_id):
    return json.loads(qm_db.read_single("SELECT prompt FROM queue WHERE id = ?", (db_id,))[0])


def flagged():
    return {row["id"] for row in qm_db.read_query("SELECT id FROM queue WHERE edited = 1")}


def test_saving_an_edit_flags_the_job_and_reports_the_change(edit_queue):
    db_id = add(job(1))
    result = edit_queue.edit_job_fields(db_id, NEW, None, has_prompt=True, has_duration=False)
    assert result["edited"] is True
    assert result["changes"] == [{"node_id": "3", "input": "text", "from": OLD, "to": NEW, "label": "Prompt"}]
    assert edit_queue.edited_map() == {str(db_id): True}

    result = edit_queue.edit_job_fields(db_id, OLD, None, has_prompt=True, has_duration=False)
    assert result["edited"] is False
    assert edit_queue.edited_map() == {}
    assert "edits" not in stored(db_id)[3].get("queue_manager", {})


def test_edited_flag_follows_a_job_to_the_archive_and_leaves_history(edit_queue):
    db_id = add(job(1))
    edit_queue.edit_job_fields(db_id, NEW, None, has_prompt=True, has_duration=False)
    qm_db.write_query("UPDATE queue SET status = 3 WHERE id = ?", (db_id,))
    assert edit_queue.edited_map() == {str(db_id): True}
    qm_db.write_query("UPDATE queue SET status = 2 WHERE id = ?", (db_id,))
    assert edit_queue.edited_map() == {}


def test_similar_jobs_share_workflow_and_original_value(edit_queue):
    source = add(job(1))
    same = add(job(2, seed=5))
    archived = add(job(3), status=3)
    other_text = add(job(4, prompt="a blue kettle"))
    other_workflow = add(job(5, workflow="street-scene"))
    running = add(job(6), status=1)
    finished = add(job(7), status=2)
    change = edit_queue.edit_job_fields(source, NEW, None, has_prompt=True, has_duration=False)["changes"][0]

    found = edit_queue.similar_jobs(source, change)["jobs"]
    assert [entry["id"] for entry in found] == [same, archived]
    assert found[0]["preview"] == "4 seconds"
    assert [entry["archived"] for entry in found] == [False, True]
    assert {source, other_text, other_workflow, running, finished}.isdisjoint(entry["id"] for entry in found)


def test_similar_jobs_skip_the_job_running_in_the_native_queue(edit_queue):
    source = add(job(1))
    busy = job(2)
    add(busy)
    edit_queue.native_queue.currently_running[0] = busy
    change = edit_queue.edit_job_fields(source, NEW, None, has_prompt=True, has_duration=False)["changes"][0]
    assert edit_queue.similar_jobs(source, change)["jobs"] == []


def test_apply_changes_only_the_selected_jobs_and_one_input(edit_queue):
    source, picked, left_out = add(job(1)), add(job(2, seed=5)), add(job(3, seed=6))
    untouched_before = stored(left_out)
    picked_before = stored(picked)
    change = edit_queue.edit_job_fields(source, NEW, None, has_prompt=True, has_duration=False)["changes"][0]

    result = edit_queue.apply_edit_to_jobs(source, change, [picked])
    assert result == {"changed": [picked], "skipped": []}
    assert stored(left_out) == untouched_before
    after = stored(picked)
    assert after[2]["3"]["inputs"]["text"] == NEW
    assert after[3]["extra_pnginfo"]["workflow"]["nodes"][0]["widgets_values"] == [NEW]
    expected = copy.deepcopy(picked_before)
    expected[2]["3"]["inputs"]["text"] = NEW
    expected[3]["extra_pnginfo"]["workflow"]["nodes"][0]["widgets_values"] = [NEW]
    expected[3]["queue_manager"] = {"edits": [{"node_id": "3", "input": "text", "original": OLD}]}
    assert after == expected
    assert flagged() == {source, picked}


def test_apply_skips_jobs_that_no_longer_fit_or_are_running(edit_queue):
    source, moved_on, running, gone = add(job(1)), add(job(2)), add(job(3)), 9999
    change = edit_queue.edit_job_fields(source, NEW, None, has_prompt=True, has_duration=False)["changes"][0]
    edit_queue.edit_job_fields(moved_on, "something else", None, has_prompt=True, has_duration=False)
    qm_db.write_query("UPDATE queue SET status = 1 WHERE id = ?", (running,))
    result = edit_queue.apply_edit_to_jobs(source, change, [moved_on, running, gone])
    assert result == {"changed": [], "skipped": [moved_on, running, gone]}
    assert stored(running)[2]["3"]["inputs"]["text"] == OLD


def test_apply_updates_the_pending_copy_held_by_comfyui(edit_queue):
    source = add(job(1))
    twin = job(2)
    twin_id = add(twin)
    edit_queue.native_queue.queue.append(copy.deepcopy(twin))
    change = edit_queue.edit_job_fields(source, NEW, None, has_prompt=True, has_duration=False)["changes"][0]
    edit_queue.apply_edit_to_jobs(source, change, [twin_id])
    assert edit_queue.native_queue.queue[0][2]["3"]["inputs"]["text"] == NEW
    assert is_edited(edit_queue.native_queue.queue[0])


def test_single_undo_restores_every_job_and_clears_edited_state(edit_queue):
    source = add(job(1))
    others = [add(job(number, seed=number)) for number in (2, 3, 4)]
    snapshots = {db_id: stored(db_id) for db_id in others}
    change = edit_queue.edit_job_fields(source, NEW, None, has_prompt=True, has_duration=False)["changes"][0]
    edit_queue.apply_edit_to_jobs(source, change, others)
    assert flagged() == {source, *others}

    result = edit_queue.apply_edit_to_jobs(source, change, others, undo=True)
    assert result == {"changed": others, "skipped": []}
    assert {db_id: stored(db_id) for db_id in others} == snapshots
    assert flagged() == {source}


def test_undo_keeps_an_older_edit_and_works_without_the_source(edit_queue):
    source, other = add(job(1)), add(job(2))
    edit_queue.edit_job_fields(other, "my own text", None, has_prompt=True, has_duration=False)
    change = {"node_id": "3", "input": "text", "from": "my own text", "to": NEW}
    edit_queue.apply_edit_to_jobs(source, change, [other])
    assert flagged() == {other}
    qm_db.write_query("DELETE FROM queue WHERE id = ?", (source,))
    result = edit_queue.apply_edit_to_jobs(source, change, [other], undo=True)
    assert result["changed"] == [other]
    assert stored(other)[2]["3"]["inputs"]["text"] == "my own text"
    assert flagged() == {other}


def test_apply_validates_its_request(edit_queue):
    source = add(job(1))
    change = {"node_id": "3", "input": "text", "from": OLD, "to": NEW}
    with pytest.raises(ValueError):
        edit_queue.apply_edit_to_jobs(source, change, [])
    with pytest.raises(ValueError):
        edit_queue.apply_edit_to_jobs(source, change, ["2"])
    with pytest.raises(ValueError):
        edit_queue.apply_edit_to_jobs(source, {**change, "to": OLD}, [2])
    with pytest.raises(LookupError):
        edit_queue.apply_edit_to_jobs(404, change, [2])


def test_seed_edit_matches_on_the_original_seed(edit_queue):
    source, same_seed, other_seed = add(job(1, seed=11)), add(job(2, seed=11)), add(job(3, seed=12))
    change = {"node_id": "5", "input": "seed", "from": 11, "to": 77}
    found = edit_queue.similar_jobs(source, change)["jobs"]
    assert [entry["id"] for entry in found] == [same_seed]
    edit_queue.apply_edit_to_jobs(source, change, [same_seed])
    assert stored(same_seed)[2]["5"]["inputs"]["seed"] == 77
    assert stored(other_seed)[2]["5"]["inputs"]["seed"] == 12


def test_exported_edited_job_stays_flagged_after_import(edit_queue):
    db_id = add(job(1))
    edit_queue.edit_job_fields(db_id, NEW, None, has_prompt=True, has_duration=False)
    exported = stored(db_id)
    qm_db.write_query("DELETE FROM queue WHERE id = ?", (db_id,))
    assert edit_queue.import_queue([exported], status=3) == (1, 1)
    assert len(flagged()) == 1
    (imported,) = flagged()
    change = {"node_id": "3", "input": "text", "from": NEW, "to": OLD}
    edit_queue.edit_job_fields(imported, OLD, None, has_prompt=True, has_duration=False)
    assert flagged() == set()
    assert change["from"] == NEW
