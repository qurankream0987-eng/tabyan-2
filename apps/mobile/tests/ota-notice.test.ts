import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { otaNoticeState } from "../lib/updates/ota-notice";

const ready = {
  enabled: true,
  platform: "ios",
  splashVisible: false,
  dismissed: false,
  downloading: false,
  pending: true,
};

test("A downloaded native update asks for a restart after the splash", () => {
  assert.equal(otaNoticeState(ready), "ready");
  assert.equal(otaNoticeState({ ...ready, pending: false, downloading: true }), "downloading");
  assert.equal(otaNoticeState({ ...ready, splashVisible: true }), "hidden");
  assert.equal(otaNoticeState({ ...ready, dismissed: true }), "hidden");
  assert.equal(otaNoticeState({ ...ready, platform: "web" }), "hidden");
  assert.equal(otaNoticeState({ ...ready, enabled: false }), "hidden");
  assert.equal(otaNoticeState({ ...ready, pending: false }), "hidden");
});

test("The app shell mounts the OTA notice and the production channel stays on this project", () => {
  const source = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
  const layout = source("../app/_layout.tsx");
  const config = source("../app.json");
  const eas = source("../eas.json");
  assert.match(layout, /OtaUpdateNotice/);
  assert.match(config, /"checkAutomatically": "ON_LOAD"/);
  assert.match(config, /https:\/\/u\.expo\.dev\/bcac43ba-905a-4b13-a834-b36051da4da6/);
  assert.match(eas, /"channel": "production"/);
});
