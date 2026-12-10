/**
 * TKT-105: door_pay_at_door request building. Run: npm test
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { PayAtDoorSchema, buildPayAtDoorRequest, filterDue } from "./pay-at-door.js";

const parse = (o: Record<string, unknown>) => PayAtDoorSchema.parse(o);

test("report and list_due read the night's report and need event_id", () => {
  assert.deepEqual(buildPayAtDoorRequest(parse({ action: "report", event_id: 7 })), { method: "GET", endpoint: "ars-nova/v1/door-collect/report", query: { event_id: 7 }, dryRun: false });
  assert.equal(buildPayAtDoorRequest(parse({ action: "list_due" })), "list_due needs event_id.");
});

test("status reads one order", () => {
  const r = buildPayAtDoorRequest(parse({ action: "status", order_id: 11177 }));
  assert.deepEqual(r, { method: "GET", endpoint: "ars-nova/v1/door-collect/11177", dryRun: false });
});

test("record is a dry run by default and carries method and amount", () => {
  const r = buildPayAtDoorRequest(parse({ action: "record", order_id: 5, method: "cash", amount: 80 }));
  assert.ok(typeof r !== "string");
  assert.equal(r.dryRun, true);
  assert.deepEqual(r.body, { method: "cash", amount: 80 });
  assert.equal(r.endpoint, "ars-nova/v1/door-collect/5");
});

test("record only writes when dry_run is false, and passes confirm_production along", () => {
  const r = buildPayAtDoorRequest(parse({ action: "record", order_id: 5, method: "card_app", amount: 80, dry_run: false, confirm_production: true }));
  assert.ok(typeof r !== "string");
  assert.equal(r.dryRun, false);
  assert.deepEqual(r.body, { method: "card_app", amount: 80, confirm_production: true });
});

test("record and undo refuse missing inputs", () => {
  assert.equal(buildPayAtDoorRequest(parse({ action: "record", order_id: 5, method: "cash" })), "record needs amount, the sum owed right now (read it with status first).");
  assert.equal(buildPayAtDoorRequest(parse({ action: "record", order_id: 5, amount: 1 })), "record needs method (cash or card_app).");
  assert.equal(buildPayAtDoorRequest(parse({ action: "undo", order_id: 5 })), "undo needs reason.");
});

test("undo goes to the undo route", () => {
  const r = buildPayAtDoorRequest(parse({ action: "undo", order_id: 5, reason: "wrong order tapped" }));
  assert.ok(typeof r !== "string");
  assert.equal(r.endpoint, "ars-nova/v1/door-collect/5/undo");
  assert.equal(r.dryRun, true);
  assert.deepEqual(r.body, { reason: "wrong order tapped" });
});

test("list_due keeps only unpaid orders", () => {
  const out = filterDue({ event_id: 7, unpaid: 80, unpaid_n: 1, orders: [{ state: "cash" }, { state: "unpaid" }, { state: "card" }] });
  assert.deepEqual(out.orders, [{ state: "unpaid" }]);
});

test("an unknown action is rejected", () => {
  assert.throws(() => parse({ action: "refund" }));
});
