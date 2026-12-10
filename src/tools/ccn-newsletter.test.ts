/**
 * CCN-45: newsletter tools. Run: npm test
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { buildNewsletterRun, buildNewsletterSettingsBody } from "./ccn-newsletter.js";

test("settings body carries only what was sent, and confirm_production only with a change", () => {
  assert.deepEqual(buildNewsletterSettingsBody({ list_id: "abc123def" }), { list_id: "abc123def" });
  assert.deepEqual(buildNewsletterSettingsBody({ enabled: false, response_format: "json" } as never), { enabled: false });
  assert.deepEqual(buildNewsletterSettingsBody({ enabled: true, confirm_production: true }), { enabled: true, confirm_production: true });
  assert.deepEqual(buildNewsletterSettingsBody({ confirm_production: true }), {});
});

test("sync and test runs", () => {
  assert.deepEqual(buildNewsletterRun({ action: "sync" }), { path: "ccn/v1/newsletter/admin/sync", body: {} });
  assert.deepEqual(buildNewsletterRun({ action: "sync", limit: 50 }), { path: "ccn/v1/newsletter/admin/sync", body: { limit: 50 } });
  assert.deepEqual(buildNewsletterRun({ action: "test", freq: "weekly" }), { path: "ccn/v1/newsletter/admin/test", body: { freq: "weekly" } });
  assert.ok("error" in buildNewsletterRun({ action: "test" }));
});

test("send needs freq and confirm, and passes confirm_production and force only when true", () => {
  assert.ok("error" in buildNewsletterRun({ action: "send", freq: "daily" }));
  assert.ok("error" in buildNewsletterRun({ action: "send", confirm: true }));
  assert.deepEqual(buildNewsletterRun({ action: "send", freq: "daily", confirm: true }), { path: "ccn/v1/newsletter/admin/send", body: { freq: "daily", confirm: true } });
  assert.deepEqual(
    buildNewsletterRun({ action: "send", freq: "weekly", confirm: true, confirm_production: true, force: false }),
    { path: "ccn/v1/newsletter/admin/send", body: { freq: "weekly", confirm: true, confirm_production: true } }
  );
});
