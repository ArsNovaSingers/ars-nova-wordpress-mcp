import { test } from "node:test";
import assert from "node:assert/strict";

import { buildVoidBody } from "./comp-void.js";

test("code is cleaned to the 8 characters the site expects", () => {
  assert.deepEqual(
    buildVoidBody({ code: " v5t6-kmrm ", reason: " CCN-36 test " }),
    { code: "V5T6KMRM", reason: "CCN-36 test" },
  );
});

test("confirm_production is sent only when asked for", () => {
  assert.equal("confirm_production" in buildVoidBody({ code: "V5T6KMRM", reason: "x y z" }), false);
  assert.equal(buildVoidBody({ code: "V5T6KMRM", reason: "x y z", confirm_production: true }).confirm_production, true);
});
