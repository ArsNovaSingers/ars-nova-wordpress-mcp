/**
 * HUB-125: singer invite tool. Run: npm test
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { buildInviteBody } from "./singer-invite.js";

test("only send: true sends; everything else is a dry run", () => {
  assert.deepEqual(buildInviteBody({ profile_id: 5 }), { id: 5, dry_run: true });
  assert.deepEqual(buildInviteBody({ profile_id: 5, send: false }), { id: 5, dry_run: true });
  assert.deepEqual(buildInviteBody({ profile_id: 5, send: "true" } as never), { id: 5, dry_run: true });
  assert.deepEqual(buildInviteBody({ profile_id: 5, send: true }), { id: 5, dry_run: false });
});

test("the staff and LIVE switches go only when true, response_format never", () => {
  assert.deepEqual(
    buildInviteBody({ profile_id: 5, allow_staff_account: false, confirm_production: false, response_format: "json" } as never),
    { id: 5, dry_run: true }
  );
  assert.deepEqual(
    buildInviteBody({ profile_id: 5, send: true, allow_staff_account: true, confirm_production: true }),
    { id: 5, dry_run: false, allow_staff_account: true, confirm_production: true }
  );
});
