import assert from "node:assert/strict";
import test from "node:test";

import {
  absorbAssetIds,
  assetIdentity,
  homeHighlightState,
  identitiesFromQueueItems,
  paintTarget,
  rememberAsset,
  resetHomeHighlightForTests,
} from "../web/js/home-highlight.mjs";

function image(type, filename = "frame.png") {
  return {images: [{filename, subfolder: "video", type}]};
}

function element() {
  const classes = new Set();
  const style = new Map();
  const dataset = {};
  return {
    dataset,
    classList: {
      toggle(name, on) {
        if (on) classes.add(name);
        else classes.delete(name);
      },
      contains(name) {
        return classes.has(name);
      },
    },
    style: {
      setProperty(name, value) {
        style.set(name, value);
      },
      removeProperty(name) {
        style.delete(name);
      },
    },
    classes,
    styleMap: style,
  };
}

test("saved outputs count, previews and repeats do not", () => {
  resetHomeHighlightForTests();
  assert.equal(assetIdentity({output: image("temp")}), null);
  assert.equal(assetIdentity({output: {images: [{filename: "live.png"}]}}), null);
  assert.equal(assetIdentity({output: null}), null);

  const saved = {prompt_id: "job-1", node: "92", output: image("output", "clip.mp4")};
  const id = assetIdentity(saved);
  assert.equal(id, "job-1\n92\nimages:video/clip.mp4");
  assert.equal(rememberAsset(saved), true);
  assert.equal(rememberAsset(saved), false);
  assert.equal(rememberAsset({
    prompt_id: "job-1",
    display_node: "10:92",
    output: {gifs: [{filename: "clip.mp4", subfolder: "video"}]},
  }), true);
  assert.equal(rememberAsset({
    prompt_id: "job-2",
    node: "3",
    output: {audio: [{filename: "take.flac", type: "output"}]},
  }), true);
  assert.equal(rememberAsset({
    prompt_id: "job-2",
    node: "3",
    output: {audio: [{filename: "scratch.flac", type: "temp"}]},
  }), false);
});

test("the first completed scan is a baseline and later files light home", () => {
  resetHomeHighlightForTests();
  const older = [{1: "job-1", 3: {outputs: {9: image("output", "old.png")}}}];
  assert.equal(absorbAssetIds(identitiesFromQueueItems(older), true), false);
  assert.deepEqual(homeHighlightState(false), {header: false, button: false});

  const newer = [
    {1: "job-2", 3: {outputs: {92: image("output", "new.mp4")}}},
    {1: "job-1", 3: {outputs: {9: image("output", "old.png")}}},
  ];
  assert.equal(absorbAssetIds(identitiesFromQueueItems(newer), false), true);
  assert.equal(absorbAssetIds(identitiesFromQueueItems(newer), false), false);
  assert.deepEqual(homeHighlightState(false), {header: true, button: true});
  assert.deepEqual(homeHighlightState(true), {header: true, button: false});
});

test("paint keeps the green style until the signal is cleared", () => {
  const home = element();
  paintTarget(home, true);
  assert.equal(home.classes.has("qm-home-highlight"), true);
  assert.equal(home.styleMap.get("background-color"), "#1f8a4c");
  assert.equal(home.dataset.qmHomeHighlight, "1");

  home.classes.delete("qm-home-highlight");
  paintTarget(home, true);
  assert.equal(home.classes.has("qm-home-highlight"), true);

  paintTarget(home, false);
  assert.equal(home.classes.has("qm-home-highlight"), false);
  assert.equal(home.styleMap.has("background-color"), false);
  assert.equal(home.dataset.qmHomeHighlight, undefined);

  const untouched = element();
  untouched.styleMap.set("background-color", "keep");
  paintTarget(untouched, false);
  assert.equal(untouched.styleMap.get("background-color"), "keep");
});
