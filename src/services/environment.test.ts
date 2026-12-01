import { test } from "node:test";
import assert from "node:assert/strict";

import { isLiveEnvironment } from "./environment.js";

// Every label currently set on a Cloud Run service, plus the README examples.
test("CCN live on its Kinsta alias is LIVE", () => {
  assert.equal(isLiveEnvironment({
    label: "LIVE (Colorado Choral Network) - choralnetwork.org, Kinsta alias choralnetworkorg.kinsta.cloud. Real public site - check wp_ops_status before any write.",
    url: "https://choralnetworkorg.kinsta.cloud",
  }), true);
});

test("CCN staging is not live", () => {
  assert.equal(isLiveEnvironment({
    label: "STAGING (Colorado Choral Network) - stg-choralnetworkorg-staging.kinsta.cloud - separate database from live. Safe to experiment.",
    url: "https://stg-choralnetworkorg-staging.kinsta.cloud",
  }), false);
});

test("ans-wordpress-kinsta (same install as live) is LIVE", () => {
  assert.equal(isLiveEnvironment({
    label: "LIVE PRODUCTION - arsnovasingers.kinsta.cloud is the SAME install as arsnovasingers.org. NOT a dev site.",
    url: "https://arsnovasingers.kinsta.cloud",
  }), true);
});

test("ans-wordpress-live and ans-wordpress-staging keep their old answers", () => {
  assert.equal(isLiveEnvironment({ label: "LIVE PRODUCTION - arsnovasingers.org.", url: "https://arsnovasingers.org" }), true);
  assert.equal(isLiveEnvironment({ label: "STAGING - stg-arsnovasingers-staging.kinsta.cloud", url: "https://stg-arsnovasingers-staging.kinsta.cloud" }), false);
});

test("emoji-prefixed Desktop labels", () => {
  assert.equal(isLiveEnvironment({ label: "⚠️ LIVE — arsnovasingers.org", url: "https://arsnovasingers.org" }), true);
  assert.equal(isLiveEnvironment({ label: "🔧 DEV — arsnovasingers.kinsta.cloud", url: "https://arsnovasingers.kinsta.cloud" }), false);
});

test("WP_ENVIRONMENT wins over label and URL", () => {
  assert.equal(isLiveEnvironment({ environment: "live", label: "STAGING", url: "https://x.kinsta.cloud" }), true);
  assert.equal(isLiveEnvironment({ environment: "staging", label: "LIVE", url: "https://example.org" }), false);
});

test("no label falls back to the URL", () => {
  assert.equal(isLiveEnvironment({ label: "https://example.org", url: "https://example.org" }), true);
  assert.equal(isLiveEnvironment({ url: "https://foo.kinsta.cloud" }), false);
});
