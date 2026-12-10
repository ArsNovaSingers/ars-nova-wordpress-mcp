import { test } from "node:test";
import assert from "node:assert/strict";
import { importRoute } from "./ccn-import.js";

test("import routes target the ccn/v1 director import routes", () => {
  assert.equal(importRoute("alpine-chorale", "search"), "ccn/v1/org/alpine-chorale/director/import");
  assert.equal(importRoute("alpine-chorale", "save"), "ccn/v1/org/alpine-chorale/director/import/save");
});
