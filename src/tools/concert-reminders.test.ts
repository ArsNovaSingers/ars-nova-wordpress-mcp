import { test } from "node:test";
import assert from "node:assert/strict";

import { planRequest } from "./concert-reminders.js";

test("send is a dry run unless dry_run is false, and passes confirm_production only when true", () => {
  assert.deepEqual(planRequest({ action: "send", event_id: 6655 }).body, { event_id: 6655, dry_run: true });
  assert.deepEqual(
    planRequest({ action: "send", event_id: 6655, dry_run: false, confirm_production: true }).body,
    { event_id: 6655, dry_run: false, confirm_production: true },
  );
  assert.equal("confirm_production" in (planRequest({ action: "send", event_id: 1, confirm_production: false }).body ?? {}), false);
});

test("get_info and set_info hit the event route; set_info sends only the fields given", () => {
  assert.deepEqual(planRequest({ action: "get_info", event_id: 6653 }), { endpoint: "ars-nova/v1/kbyg/event/6653", method: "GET" });
  const r = planRequest({ action: "set_info", event_id: 6653, parking: "Lot B", note: "" });
  assert.equal(r.method, "POST");
  assert.deepEqual(r.body, { scope: "event", parking: "Lot B", note: "" });
  assert.throws(() => planRequest({ action: "set_info", event_id: 6653 }), /at least one field/);
});

test("set_info carries details_url, doors, summary and send_at", () => {
  assert.deepEqual(
    planRequest({ action: "set_info", event_id: 6655, details_url: "", doors: "Doors open at 7:00 PM.", send_at: "2026-12-17 08:00", confirm_production: true }).body,
    { scope: "event", details_url: "", doors: "Doors open at 7:00 PM.", send_at: "2026-12-17 08:00", confirm_production: true },
  );
  assert.deepEqual(planRequest({ action: "set_info", event_id: 6655, scope: "production", summary: "x" }).body, { scope: "production", summary: "x" });
  assert.throws(() => planRequest({ action: "set_info", event_id: 6655, summary: "x" }), /scope production/);
});

test("page reads one production or all; set_page needs a mode and an id", () => {
  assert.deepEqual(planRequest({ action: "page" }), { endpoint: "ars-nova/v1/kbyg/page", method: "GET", params: {} });
  assert.deepEqual(planRequest({ action: "page", event_id: 6655, include_html: true }).params, { event_id: 6655, include_html: true });
  assert.deepEqual(planRequest({ action: "set_page", production_id: 78, mode: "generated", confirm_production: true }).body, { production_id: 78, mode: "generated", confirm_production: true });
  assert.throws(() => planRequest({ action: "set_page", event_id: 6655 }), /mode/);
  assert.throws(() => planRequest({ action: "set_page", mode: "off" }), /event_id/);
});

test("missing inputs are refused before any request", () => {
  assert.throws(() => planRequest({ action: "preview" }), /event_id/);
  assert.throws(() => planRequest({ action: "test_send", event_id: 1 }), /to/);
  assert.throws(() => planRequest({ action: "engine" }), /engine_on/);
});

test("status, test_send, backfill, engine and mark_manual map to their routes", () => {
  assert.deepEqual(planRequest({ action: "status" }), { endpoint: "ars-nova/v1/kbyg/status", method: "GET", params: {} });
  assert.deepEqual(planRequest({ action: "test_send", event_id: 2, to: "jon@arsnovasingers.org" }).body, { event_id: 2, to: "jon@arsnovasingers.org" });
  assert.deepEqual(planRequest({ action: "backfill" }).body, { dry_run: true });
  assert.deepEqual(planRequest({ action: "engine", engine_on: true }).body, { engine: true });
  assert.deepEqual(planRequest({ action: "mark_manual", event_id: 6653, note_text: "Sent by hand Dec 12" }).body, { event_id: 6653, note: "Sent by hand Dec 12" });
});
