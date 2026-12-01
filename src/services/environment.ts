/**
 * Decides whether this connector points at a LIVE (public) site.
 *
 * The old check was URL-only: anything on kinsta.cloud counted as dev. That is
 * wrong for any site that serves LIVE from its Kinsta alias — the CCN live
 * connector (choralnetworkorg.kinsta.cloud) and ans-wordpress-kinsta
 * (arsnovasingers.kinsta.cloud, the same install as arsnovasingers.org) both
 * reported "dev/staging, safe to experiment" while their own labels said LIVE.
 *
 * Order, most explicit first:
 *   1. WP_ENVIRONMENT  — "live" | "production" | "prod"  vs  "staging" | "dev" | "development" | "local"
 *   2. WP_ENV_LABEL    — whatever its first word says, ignoring leading emoji/punctuation
 *                        ("LIVE …", "⚠️ LIVE …", "LIVE PRODUCTION …", "STAGING …", "🔧 DEV …")
 *   3. WP_SITE_URL     — the old heuristic, kept only as the last resort
 */
export function isLiveEnvironment(opts: {
  environment?: string | undefined;
  label?: string | undefined;
  url: string;
}): boolean {
  const env = (opts.environment ?? "").trim().toLowerCase();
  if (["live", "production", "prod"].includes(env)) return true;
  if (["staging", "stage", "dev", "development", "local", "test"].includes(env)) return false;

  const first = (opts.label ?? "").replace(/^[^A-Za-z0-9]+/, "").match(/^[A-Za-z]+/)?.[0]?.toUpperCase();
  if (first === "LIVE" || first === "PRODUCTION" || first === "PROD") return true;
  if (first === "STAGING" || first === "STAGE" || first === "DEV" || first === "DEVELOPMENT" || first === "LOCAL") return false;

  const url = opts.url;
  return !url.includes("kinsta.cloud") && !url.includes("staging") && !url.includes("dev");
}
