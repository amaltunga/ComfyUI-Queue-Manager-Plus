"""Work out what an edit changed, remember the original values, and find jobs the same edit fits.

An edit is a list of changes. Each change names one plain input on one node of the saved graph:
{"node_id": "138", "input": "value", "from": <old>, "to": <new>}. The original values are kept on the
job itself, so a job counts as edited only while some input differs from what it was queued with.
"""

import copy

from .job_fields import field_label, read_job_fields, write_input

_SCALARS = (str, int, float, bool)
_MAX_TEXT = 20000


def _mapping(value):
    return value if isinstance(value, dict) else {}


def _graph(item):
    return item[2] if len(item) > 2 and isinstance(item[2], dict) else {}


def _inputs(item, node_id):
    return _mapping(_mapping(_graph(item).get(str(node_id))).get("inputs"))


def _plain(value):
    return isinstance(value, _SCALARS)


def _same(a, b):
    if isinstance(a, bool) or isinstance(b, bool):
        return type(a) is type(b) and a == b
    return a == b


def snapshot(item):
    """A copy of the graph to compare against after an edit."""
    return copy.deepcopy(_graph(item))


def diff_graphs(before, after):
    """Plain inputs whose value differs between two graphs, in node and input order."""
    changes = []
    for node_id in sorted(after, key=str):
        old_node, new_node = _mapping(before.get(node_id)), _mapping(after.get(node_id))
        old_inputs, new_inputs = _mapping(old_node.get("inputs")), _mapping(new_node.get("inputs"))
        for key in sorted(new_inputs):
            if key not in old_inputs:
                continue
            old, new = old_inputs[key], new_inputs[key]
            if _plain(old) and _plain(new) and not _same(old, new):
                changes.append({"node_id": str(node_id), "input": key, "from": old, "to": new})
    return changes


def describe_changes(item, changes):
    return [{**change, "label": field_label(item, change["node_id"], change["input"])} for change in changes]


def clean_change(change):
    """Validate a change sent by the browser and return only its known keys."""
    if not isinstance(change, dict):
        raise ValueError("Expected a change to apply")
    node_id, key = change.get("node_id"), change.get("input")
    if not isinstance(node_id, (str, int)) or isinstance(node_id, bool) or not str(node_id):
        raise ValueError("The change has no node")
    if not isinstance(key, str) or not key:
        raise ValueError("The change has no setting")
    if "from" not in change or "to" not in change:
        raise ValueError("The change needs an old and a new value")
    old, new = change["from"], change["to"]
    if not _plain(old) or not _plain(new):
        raise ValueError("Only plain text, number and on/off settings can be applied to other jobs")
    if isinstance(new, str) and len(new) > _MAX_TEXT:
        raise ValueError("The new value is too long")
    if _same(old, new):
        raise ValueError("The change does not change anything")
    return {"node_id": str(node_id), "input": key, "from": old, "to": new}


def fits(item, change, expect="from"):
    """True when this job has the input and it still holds the expected value."""
    inputs = _inputs(item, change["node_id"])
    return change["input"] in inputs and _plain(inputs[change["input"]]) and _same(inputs[change["input"]], change[expect])


def apply_change(item, change, undo=False):
    """Set the new value (or put the old one back) on one job and update its edited records."""
    value = change["from"] if undo else change["to"]
    write_input(item, change["node_id"], change["input"], value)
    record_edits(item, [] if undo else [{"node_id": change["node_id"], "input": change["input"], "from": change["from"]}])


def _records(item):
    metadata = _mapping(item[3].get("queue_manager")) if len(item) > 3 and isinstance(item[3], dict) else {}
    records = metadata.get("edits")
    return [r for r in records if isinstance(r, dict)] if isinstance(records, list) else []


def record_edits(item, changes):
    """Remember the first value of each changed input, then forget inputs that are back to it."""
    records = _records(item)
    known = {(record.get("node_id"), record.get("input")) for record in records}
    for change in changes:
        key = (change["node_id"], change["input"])
        if key not in known:
            records.append({"node_id": change["node_id"], "input": change["input"], "original": change["from"]})
            known.add(key)
    kept = []
    for record in records:
        inputs = _inputs(item, record.get("node_id"))
        current = inputs.get(record.get("input"))
        if record.get("input") in inputs and not _same(current, record.get("original")):
            kept.append(record)
    if len(item) > 3 and isinstance(item[3], dict):
        metadata = item[3].get("queue_manager")
        if kept:
            if not isinstance(metadata, dict):
                metadata = item[3]["queue_manager"] = {}
            metadata["edits"] = kept
        elif isinstance(metadata, dict):
            metadata.pop("edits", None)
            if not metadata:
                del item[3]["queue_manager"]


def is_edited(item):
    return bool(_records(item))


def preview(item, change):
    """A short line that tells similar jobs apart in the checklist."""
    fields = read_job_fields(item)
    text = fields["prompt"] if fields["prompt_editable"] and fields["prompt"] != change["from"] else None
    if text is None and fields["duration_editable"] and fields["duration"] is not None:
        seconds = fields["duration"]
        text = f"{seconds:g} seconds"
    if text is None:
        text = str(change["from"])
    text = " ".join(text.split())
    return text if len(text) <= 90 else text[:89] + "…"
