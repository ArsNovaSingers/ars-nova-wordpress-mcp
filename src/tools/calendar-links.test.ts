import { test } from "node:test";
import assert from "node:assert/strict";

import {
  aggregate, attributionOf, firstOrderByEmail, linkPath, normaliseSite, shortCode, targetPath, type RawOrder,
} from "./calendar-links.js";

test("short code matches the seven links already on staging", () => {
  assert.equal(shortCode("sound-and-motion"), "snm");
  assert.equal(shortCode("jingle-bells-and-pines"), "jbnp");
  assert.equal(linkPath("Visit-Denver", "sound-and-motion"), "/go/visitdenver-snm");
  assert.equal(linkPath("yodel", "sound-and-motion"), "/go/yodel-snm");
});

test("target carries the three tags and nothing else", () => {
  assert.equal(
    targetPath("visitdenver", "sound-and-motion"),
    "/this-season/sound-and-motion/?utm_source=visitdenver&utm_medium=calendar&utm_campaign=sound-and-motion",
  );
  assert.equal(normaliseSite("Boulder Downtown"), "boulderdowntown");
});

test("attribution reads utm_source, strips www, falls back to direct", () => {
  const m = (src: string, kind: string) => [
    { key: "_wc_order_attribution_utm_source", value: src },
    { key: "_wc_order_attribution_source_type", value: kind },
  ];
  assert.equal(attributionOf(m("www.visitdenver.com", "referral")).source, "visitdenver.com");
  assert.equal(attributionOf(m("(direct)", "typed")).source, "(direct)");
  assert.equal(attributionOf([]).source, "(direct)");
});

const line = (name: string, qty: number, total: string, ev: string) => ({
  name, quantity: qty, total, meta_data: [{ key: "_ans_event_id", value: ev }, { key: "When", value: "Fri, Feb 5, 2027 · 7:30 pm" }],
});
const order = (id: number, email: string, date: string, src: string, lines = [line("Sound & Motion · Adult", 2, "80.00", "6659")], extra: object[] = []): RawOrder => ({
  id, status: "completed", date_created_gmt: date, billing: { email },
  line_items: lines, meta_data: [{ key: "_wc_order_attribution_utm_source", value: src }, ...extra] as never,
});

test("new vs returning: repeat buyer or list member is returning", () => {
  const history = [
    { id: 1, status: "completed", date_created_gmt: "2026-01-01 10:00:00", billing: { email: "old@x.org" } },
    { id: 2, status: "completed", date_created_gmt: "2026-12-01 10:00:00", billing: { email: "old@x.org" } },
    { id: 3, status: "completed", date_created_gmt: "2026-12-02 10:00:00", billing: { email: "new@x.org" } },
    { id: 4, status: "completed", date_created_gmt: "2026-12-03 10:00:00", billing: { email: "listy@x.org" } },
  ];
  const orders = [
    order(2, "old@x.org", "2026-12-01 10:00:00", "visitdenver"),
    order(3, "new@x.org", "2026-12-02 10:00:00", "visitdenver"),
    order(4, "listy@x.org", "2026-12-03 10:00:00", "yodel"),
  ];
  const agg = aggregate(orders, firstOrderByEmail(history), {
    project: "sound & motion", excludeTestEmails: true, onList: (e) => (e === "listy@x.org" ? true : false),
  });
  const vd = agg.rows.find((r) => r.source === "visitdenver")!;
  assert.deepEqual([vd.orders, vd.tickets, vd.dollars, vd.new_orders, vd.returning_orders], [2, 4, 160, 1, 1]);
  const yo = agg.rows.find((r) => r.source === "yodel")!;
  assert.deepEqual([yo.new_orders, yo.returning_orders], [0, 1]);
});

test("comps, tests and other projects are excluded", () => {
  const agg = aggregate([
    order(5, "a@x.org", "2026-12-05 10:00:00", "yodel", undefined, [{ key: "_ans_comp", value: "yes" }]),
    order(6, "t@example.com", "2026-12-05 10:00:00", "yodel"),
    order(7, "b@x.org", "2026-12-05 10:00:00", "yodel", [line("Crosscurrents · Adult", 1, "40.00", "7000")]),
  ], new Map(), { project: "Sound & Motion", excludeTestEmails: true });
  assert.equal(agg.rows.length, 0);
  assert.equal(agg.excluded_comp_orders, 1);
  assert.equal(agg.excluded_test_orders, 1);
});
