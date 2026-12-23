/**
 * ANA-8: livestream access tool. Run: npm test
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { buildLivestreamQuery } from "./livestream-access.js";
import { buildAskSettingsBody } from "./ask-settings.js";

test("query carries only concert and email when sent, never response_format", () => {
  assert.deepEqual(buildLivestreamQuery({}), {});
  assert.deepEqual(buildLivestreamQuery({ concert: "  Darkness " }), { concert: "Darkness" });
  assert.deepEqual(buildLivestreamQuery({ email: "a@example.com", response_format: "json" } as never), { email: "a@example.com" });
  assert.deepEqual(buildLivestreamQuery({ concert: "  " }), {});
});

test("the livestream switches go through the Ask settings tool, false kept", () => {
  assert.deepEqual(buildAskSettingsBody({ livestream_singers: false }), { livestream_singers: false });
  assert.deepEqual(
    buildAskSettingsBody({ livestream_inperson_early: true, livestream_trust_account_email: false }),
    { livestream_inperson_early: true, livestream_trust_account_email: false }
  );
});
