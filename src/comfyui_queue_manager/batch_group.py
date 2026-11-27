"""Group id recorded when several jobs are submitted in one action.

A row stays ungrouped unless the job already carries that id. Close submit
times are not a group.
"""

import re

from .promotion import workflow_block_color

_GROUP_ID = re.compile(
    r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
)


def clean_group_id(value):
    if not isinstance(value, str) or not _GROUP_ID.fullmatch(value):
        return None
    return value.lower()


def submission_group_id(item):
    """Return the id stamped on this submission, or None when the job has none."""
    if not isinstance(item, (list, tuple)) or len(item) < 4 or not isinstance(item[3], dict):
        return None
    extra = item[3]
    workflow = extra.get("extra_pnginfo")
    if isinstance(workflow, dict):
        workflow = workflow.get("workflow")
    else:
        workflow = None
    candidates = [extra.get("queue_manager_group")]
    if isinstance(workflow, dict):
        candidates.append(workflow.get("queue_manager_group"))
    for candidate in candidates:
        group_id = clean_group_id(candidate)
        if group_id:
            return group_id
    return None


def batch_mark(group_id):
    group_id = clean_group_id(group_id)
    if not group_id:
        return None
    return {"label": group_id[:4], "color": workflow_block_color(group_id)}
