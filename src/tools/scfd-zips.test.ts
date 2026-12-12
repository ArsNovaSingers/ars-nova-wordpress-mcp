import { test } from "node:test";
import assert from "node:assert/strict";

import { buildScfdQuery } from "./scfd-zips.js";

test("event ids become a comma list and csv asks for format=csv", () => {
  assert.deepEqual(
    buildScfdQuery({ event_ids: [6653, 6655], include_csv: true }),
    { event_ids: "6653,6655", format: "csv" },
  );
});

test("nothing optional is sent when it is not given", () => {
  assert.deepEqual(buildScfdQuery({ project_id: 12 }), { project_id: 12 });
  assert.equal("format" in buildScfdQuery({ project_id: 12, include_csv: false }), false);
});

test("the date window is passed through", () => {
  assert.deepEqual(
    buildScfdQuery({ event_ids: [1], date_from: "2026-10-01", date_to: "2026-12-13" }),
    { event_ids: "1", date_from: "2026-10-01", date_to: "2026-12-13" },
  );
});
