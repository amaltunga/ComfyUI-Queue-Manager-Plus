import assert from 'node:assert/strict';
import test from 'node:test';
import {changeSummary, changedLabel, confirmLabel, fetchSimilar, selectionSummary, shortText} from '../web/js/similar-edits.js';

test('long text is cut to one short line', () => {
  assert.equal(shortText('a red   bicycle\non a floor'), 'a red bicycle on a floor');
  const cut = shortText('x'.repeat(100), 20);
  assert.equal(cut.length, 20);
  assert.ok(cut.endsWith('…'));
});

test('a change reads as old to new', () => {
  assert.equal(
    changeSummary({label: 'Prompt', from: 'red bike', to: 'yellow bike'}),
    'Prompt: “red bike” → “yellow bike”'
  );
  assert.equal(changeSummary({label: 'KSampler seed', input: 'seed', from: 11, to: 12}), 'KSampler seed: 11 → 12');
  assert.equal(changeSummary({input: 'seed', from: 1, to: 2}), 'seed: 1 → 2');
});

test('the confirm button counts the selected jobs', () => {
  assert.equal(confirmLabel(0), 'Apply to 0 jobs');
  assert.equal(confirmLabel(1), 'Apply to 1 job');
  assert.equal(confirmLabel(7), 'Apply to 7 jobs');
  assert.equal(selectionSummary(5, 2), '2 of 5 selected');
});

test('the result says how many jobs changed and were skipped', () => {
  assert.equal(changedLabel(1, 0), '1 job changed');
  assert.equal(changedLabel(3, 0), '3 jobs changed');
  assert.equal(changedLabel(2, 1), '2 jobs changed, 1 skipped because they no longer matched');
});

test('only the change itself is sent to find similar jobs, and the label is kept', async t => {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push([url, JSON.parse(options.body)]);
    return {
      ok: true,
      json: async () => ({change: {node_id: '3', input: 'text', from: 'a', to: 'b'}, jobs: [{id: 4}]})
    };
  });
  const found = await fetchSimilar('9', {node_id: '3', input: 'text', from: 'a', to: 'b', label: 'Prompt'});
  assert.deepEqual(requests, [
    ['/queue_manager/similar_jobs', {id: 9, change: {node_id: '3', input: 'text', from: 'a', to: 'b'}}]
  ]);
  assert.equal(found.change.label, 'Prompt');
  assert.deepEqual(found.jobs, [{id: 4}]);
});

test('a refused request reports the server message', async t => {
  t.mock.method(globalThis, 'fetch', async () => ({ok: false, status: 400, json: async () => ({error: 'Nope'})}));
  await assert.rejects(fetchSimilar('9', {node_id: '3', input: 'text', from: 'a', to: 'b'}), /Nope/);
});
