import assert from "node:assert/strict";
import test from "node:test";

import {
  clampRemaining,
  formatStatDuration,
  queueStatsPresentation,
  readEstimate,
  summarizeQueue,
} from "../web/js/queue-stats.mjs";

test("duration matches the tile format", () => {
  assert.equal(formatStatDuration(961), "16m 1s");
  assert.equal(formatStatDuration(1309), "21m 49s");
  assert.equal(formatStatDuration(60), "1m");
  assert.equal(formatStatDuration(45.4), "45s");
  assert.equal(formatStatDuration(3661), "1h 1m 1s");
  assert.equal(formatStatDuration(0), "0s");
  assert.equal(formatStatDuration(null), "--");
});

test("running estimate is scaled by remaining progress and blank jobs are left out", () => {
  const summary = summarizeQueue([
    { running: true, estimate: 200 },
    { running: false, estimate: 180 },
    { running: false, estimate: 180 },
    { running: false, estimate: 187 },
    { running: false, estimate: 187 },
    { running: false, estimate: null },
    { running: false, estimate: undefined },
  ], 0.44);

  assert.equal(summary.total, 7);
  assert.equal(summary.running, 1);
  assert.equal(summary.waiting, 6);
  assert.equal(summary.withEstimate, 5);
  assert.equal(summary.withoutEstimate, 2);
  assert.equal(summary.runningIncluded, 1);
  assert.equal(summary.seconds, 200 * 0.44 + 180 + 180 + 187 + 187);

  const view = queueStatsPresentation(summary);
  assert.equal(view.countValue, "7");
  assert.equal(view.countLabel, "jobs in queue");
  assert.equal(view.countSub, "1 running + 6 waiting");
  assert.equal(view.timeValue, formatStatDuration(summary.seconds));
  assert.equal(view.timeLabel, "estimated, 5 of 7 jobs");
  assert.equal(view.timeSub, "incl. running job");
  assert.equal(view.warning, "2 jobs not included (no estimate yet)");
});

test("every queued job has an estimate", () => {
  const view = queueStatsPresentation(summarizeQueue([
    { running: true, estimate: 90 },
    { running: false, estimate: 30 },
  ], 1));
  assert.equal(view.timeValue, "2m");
  assert.equal(view.timeLabel, "estimated, all 2 jobs");
  assert.equal(view.timeSub, "incl. running job");
  assert.equal(view.warning, null);
});

test("a single missing estimate is singular", () => {
  const view = queueStatsPresentation(summarizeQueue([
    { running: true, estimate: 61 },
    { running: false, estimate: null },
  ], 1));
  assert.equal(view.timeValue, "1m 1s");
  assert.equal(view.warning, "1 job not included (no estimate yet)");
});

test("no estimates yet", () => {
  const view = queueStatsPresentation(summarizeQueue([
    { running: true, estimate: null },
    { running: false, estimate: "soon" },
    { running: false, estimate: -4 },
    { running: false, estimate: Number.NaN },
    { running: false },
  ], 0.2));
  assert.equal(view.countValue, "5");
  assert.equal(view.countSub, "1 running + 4 waiting");
  assert.equal(view.timeValue, "--");
  assert.equal(view.timeLabel, "No estimates yet");
  assert.equal(view.timeSub, "");
  assert.equal(view.warning, "All 5 jobs are waiting for a first estimate");
});

test("one job with no estimate uses the singular warning", () => {
  const view = queueStatsPresentation(summarizeQueue([{ running: false, estimate: null }]));
  assert.equal(view.warning, "All 1 job is waiting for a first estimate");
  assert.equal(view.countSub, "0 running + 1 waiting");
});

test("empty queue", () => {
  const view = queueStatsPresentation(summarizeQueue([]));
  assert.deepEqual(view, {
    countValue: "0",
    countLabel: "jobs in queue",
    countSub: "Queue is empty",
    timeValue: "--",
    timeLabel: "estimated time",
    timeSub: "Nothing queued",
    warning: null,
  });
});

test("waiting-only time does not claim the running job", () => {
  const view = queueStatsPresentation(summarizeQueue([
    { running: true, estimate: null },
    { running: false, estimate: 30 },
  ], 0.5));
  assert.equal(view.timeValue, "30s");
  assert.equal(view.timeSub, "waiting jobs");
  assert.equal(view.timeLabel, "estimated, 1 of 2 jobs");
});

test("remaining progress is clamped and unknown progress keeps the full estimate", () => {
  assert.equal(clampRemaining(-1), 0);
  assert.equal(clampRemaining(2), 1);
  assert.equal(clampRemaining(Number.NaN), 1);
  assert.equal(clampRemaining("nope"), 1);
  const full = summarizeQueue([{ running: true, estimate: 10 }], Number.NaN);
  const done = summarizeQueue([{ running: true, estimate: 10 }], 0);
  const over = summarizeQueue([{ running: true, estimate: 10 }], 4);
  assert.equal(full.seconds, 10);
  assert.equal(done.seconds, 0);
  assert.equal(over.seconds, 10);
});

test("non-numbers are not estimates", () => {
  assert.equal(readEstimate(true), null);
  assert.equal(readEstimate(false), null);
  assert.equal(readEstimate("12"), null);
  assert.equal(readEstimate(12), 12);
});

test("unloaded stats stay blank", () => {
  const view = queueStatsPresentation(summarizeQueue([{ running: true, estimate: 10 }]), { loaded: false });
  assert.equal(view.countValue, "—");
  assert.equal(view.timeValue, "—");
  assert.equal(view.warning, null);
});
