import { test } from "node:test";
import assert from "node:assert/strict";
import { joinRoute } from "./ccn-join.js";

test("join routes target the ccn/v1 org routes", () => {
  assert.equal(joinRoute("alpine-chorale", "join-link"), "ccn/v1/org/alpine-chorale/join-link");
  assert.equal(joinRoute("alpine-chorale", "join-report"), "ccn/v1/org/alpine-chorale/join-report");
});
