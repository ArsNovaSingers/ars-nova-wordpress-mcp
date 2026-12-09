/**
 * HUB-107: Ask settings tools. Run: npm test
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { buildAskSettingsBody } from "./ask-settings.js";

test("body carries only the settings that were sent", () => {
  assert.deepEqual(buildAskSettingsBody({ ask_enabled: false }), { ask_enabled: false });
  assert.deepEqual(buildAskSettingsBody({ ask_daily_cap: 80, model: "claude-haiku-5-5" }), { ask_daily_cap: 80, model: "claude-haiku-5-5" });
});

test("false and zero-like values are kept, response_format is dropped, nothing sent gives an empty body", () => {
  assert.deepEqual(buildAskSettingsBody({ ask_enabled: false, response_format: "json" } as never), { ask_enabled: false });
  assert.deepEqual(buildAskSettingsBody({}), {});
});
