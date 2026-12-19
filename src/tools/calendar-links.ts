/**
 * Calendar-listing tracked links and the sales-by-source report (MKT-139).
 *
 *   ans_make_calendar_link  create or return the /go/<site>-<code> short link for one listing site
 *   ans_sales_by_source     orders, tickets and dollars per source per concert, new vs returning
 *
 * Both talk to the site this connector is configured for (STAGING or LIVE). Links live in the
 * Redirection plugin (redirection/v1); the report reads WooCommerce orders (wc/v3), whose
 * _wc_order_attribution_* meta is written by WooCommerce itself from the utm tags on the link.
 */
import { createHash } from "node:crypto";
import axios from "axios";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { getSiteUrl, makeApiRequest } from "../services/wp-client.js";
import { toolError, toolResult } from "../services/formatters.js";
import { ResponseFormatField } from "../schemas/common.js";
import { ResponseFormat } from "../types.js";

const REDIRECTION_NS = "redirection/v1";
const DEFAULT_GROUP_NAME = "Calendar links";
const DEFAULT_AUDIENCE = "e18de815f6";
/** Redirection's page index is 0-based and its per_page minimum is 5. */
const RD_PAGE_SIZE = 200;

// ---------------------------------------------------------------------------
// Pure helpers (exported for tests)
// ---------------------------------------------------------------------------

/** 'sound-and-motion' -> 'snm'; 'jingle-bells-and-pines' -> 'jbnp'. "and" counts as n. */
export function shortCode(projectSlug: string): string {
  return projectSlug
    .toLowerCase()
    .split("-")
    .filter(Boolean)
    .map((w) => (w === "and" ? "n" : w[0]))
    .join("");
}

/** Lower-case letters and digits only, so 'Visit-Denver' and 'visitdenver' are one site. */
export function normaliseSite(site: string): string {
  return site.toLowerCase().replace(/[^a-z0-9]/g, "");
}

export function linkPath(site: string, projectSlug: string, code?: string): string {
  return `/go/${normaliseSite(site)}-${(code ?? shortCode(projectSlug)).toLowerCase()}`;
}

export function targetPath(site: string, projectSlug: string, pagePath?: string): string {
  const base = pagePath ?? `/this-season/${projectSlug}/`;
  const q = new URLSearchParams({
    utm_source: normaliseSite(site),
    utm_medium: "calendar",
    utm_campaign: projectSlug,
  });
  return `${base}${base.includes("?") ? "&" : "?"}${q.toString()}`;
}

interface MetaItem { key: string; value: unknown }

export function metaValue(meta: MetaItem[] | undefined, key: string): string {
  const hit = (meta ?? []).find((m) => m.key === key);
  return hit && (typeof hit.value === "string" || typeof hit.value === "number") ? String(hit.value) : "";
}

export interface Attribution { source: string; kind: string; medium: string }

/** WooCommerce puts the referrer host or search engine in utm_source for non-utm visits too. */
export function attributionOf(meta: MetaItem[] | undefined): Attribution {
  const kind = metaValue(meta, "_wc_order_attribution_source_type") || "unknown";
  let source = metaValue(meta, "_wc_order_attribution_utm_source").toLowerCase().replace(/^www\./, "");
  if (!source || source === "(direct)" || source === "direct") source = kind === "admin" ? "(admin)" : "(direct)";
  return { source, kind, medium: metaValue(meta, "_wc_order_attribution_utm_medium").toLowerCase() };
}

export function isTestEmail(email: string): boolean {
  return /@example\.(com|org|net)$/i.test(email);
}

export interface RawLine {
  name: string; quantity: number; total: string; meta_data?: MetaItem[];
}
export interface RawOrder {
  id: number; status: string; date_created_gmt: string;
  billing?: { email?: string }; line_items?: RawLine[]; meta_data?: MetaItem[];
}
export interface HistoryOrder { id: number; status: string; date_created_gmt: string; billing?: { email?: string } }

const PAID = new Set(["processing", "completed"]);

/** Earliest paid order time per email, from the whole order history. */
export function firstOrderByEmail(history: HistoryOrder[]): Map<string, string> {
  const first = new Map<string, string>();
  for (const o of history) {
    const email = (o.billing?.email ?? "").trim().toLowerCase();
    if (!email || !PAID.has(o.status)) continue;
    const cur = first.get(email);
    if (!cur || o.date_created_gmt < cur) first.set(email, o.date_created_gmt);
  }
  return first;
}

export interface Concert { key: string; label: string }

export function concertOf(line: RawLine): Concert {
  const eventId = metaValue(line.meta_data, "_ans_event_id");
  const when = metaValue(line.meta_data, "When");
  const project = line.name.replace(/&amp;/g, "&").split(/\s[·—-]\s/)[0].trim();
  return { key: eventId || `${project}|${when}`, label: when ? `${project}, ${when}` : project };
}

export function lineMatches(line: RawLine, project?: string, eventIds?: number[]): boolean {
  if (eventIds && eventIds.length && !eventIds.map(String).includes(metaValue(line.meta_data, "_ans_event_id"))) return false;
  if (project && !line.name.replace(/&amp;/g, "&").toLowerCase().includes(project.toLowerCase())) return false;
  return true;
}

export interface Row {
  concert: string; source: string; kind: string;
  orders: number; tickets: number; dollars: number; new_orders: number; returning_orders: number;
}

export interface AggregateOptions {
  project?: string; eventIds?: number[]; excludeTestEmails: boolean;
  /** true if the email was on the Mailchimp audience before the given order time; undefined = unknown. */
  onList?: (email: string, orderTime: string) => boolean | undefined;
}

export interface Aggregate { rows: Row[]; excluded_comp_orders: number; excluded_test_orders: number; orders_counted: number }

export function aggregate(orders: RawOrder[], first: Map<string, string>, opt: AggregateOptions): Aggregate {
  const cells = new Map<string, Row>();
  let comp = 0, test = 0, counted = 0;
  for (const o of orders) {
    if (!PAID.has(o.status)) continue;
    const lines = (o.line_items ?? []).filter((l) => lineMatches(l, opt.project, opt.eventIds));
    if (!lines.length) continue;
    if (metaValue(o.meta_data, "_ans_comp") === "yes") { comp++; continue; }
    const email = (o.billing?.email ?? "").trim().toLowerCase();
    if (opt.excludeTestEmails && email && isTestEmail(email)) { test++; continue; }
    counted++;
    const earlier = first.get(email);
    const repeatBuyer = !!earlier && earlier < o.date_created_gmt;
    const onList = email && opt.onList ? opt.onList(email, o.date_created_gmt) === true : false;
    const returning = repeatBuyer || onList;
    const attr = attributionOf(o.meta_data);
    const seen = new Set<string>();
    for (const l of lines) {
      const c = concertOf(l);
      const k = `${c.key}\u0000${attr.source}`;
      let row = cells.get(k);
      if (!row) {
        row = { concert: c.label, source: attr.source, kind: attr.kind, orders: 0, tickets: 0, dollars: 0, new_orders: 0, returning_orders: 0 };
        cells.set(k, row);
      }
      row.tickets += l.quantity;
      row.dollars += parseFloat(l.total) || 0;
      if (!seen.has(k)) {
        seen.add(k);
        row.orders += 1;
        if (returning) row.returning_orders += 1; else row.new_orders += 1;
      }
    }
  }
  const rows = [...cells.values()].sort((a, b) => a.concert.localeCompare(b.concert) || b.dollars - a.dollars);
  for (const r of rows) r.dollars = Math.round(r.dollars * 100) / 100;
  return { rows, excluded_comp_orders: comp, excluded_test_orders: test, orders_counted: counted };
}

// ---------------------------------------------------------------------------
// Redirection plugin access
// ---------------------------------------------------------------------------

interface RawRedirect {
  id: number; url: string; action_code?: number; hits?: number; last_access?: string; group_id?: number;
  enabled?: boolean; action_data?: { url?: string } | string;
}
interface RedirectList { items?: RawRedirect[]; total?: number }
interface RawGroup { id: number; name: string; module_id?: number }

async function listRedirects(urlFilter: string): Promise<RawRedirect[]> {
  const out: RawRedirect[] = [];
  for (let page = 0; page < 20; page++) {
    const r = await makeApiRequest<RedirectList>(`${REDIRECTION_NS}/redirect`, "GET", {
      per_page: RD_PAGE_SIZE, page, filterBy: { url: urlFilter },
    });
    const items = r.data.items ?? [];
    out.push(...items);
    if (out.length >= (r.data.total ?? 0) || items.length === 0) break;
  }
  return out;
}

async function findGroup(name: string): Promise<RawGroup | undefined> {
  const r = await makeApiRequest<{ items?: RawGroup[] }>(`${REDIRECTION_NS}/group`, "GET", { per_page: RD_PAGE_SIZE, page: 0 });
  return (r.data.items ?? []).find((g) => g.name.toLowerCase() === name.toLowerCase());
}

/** Find or create the named group. Returns undefined (with a reason) if the plugin refuses. */
async function ensureGroup(name: string): Promise<{ id?: number; warning?: string }> {
  try {
    const found = await findGroup(name);
    if (found) return { id: found.id };
    await makeApiRequest(`${REDIRECTION_NS}/group`, "POST", undefined, { name, module_id: 1, status: "enabled" });
    const made = await findGroup(name);
    return made ? { id: made.id } : { warning: `Could not confirm group "${name}" after creating it.` };
  } catch (e) {
    return { warning: `Group "${name}" unavailable (${e instanceof Error ? e.message : String(e)}); used group 1.` };
  }
}

function targetOf(r: RawRedirect): string {
  return typeof r.action_data === "string" ? r.action_data : (r.action_data?.url ?? "");
}

// ---------------------------------------------------------------------------
// Mailchimp (optional): was this buyer on the audience before the order?
// ---------------------------------------------------------------------------

export function mailchimpBase(apiKey: string): string | undefined {
  const dc = apiKey.split("-")[1];
  return dc ? `https://${dc}.api.mailchimp.com/3.0` : undefined;
}

async function loadAudience(emails: string[], apiKey: string, audience: string): Promise<Map<string, string | null>> {
  const base = mailchimpBase(apiKey);
  const joined = new Map<string, string | null>(); // email -> joined iso, null = not a member, "" = member, date unknown
  if (!base) return joined;
  const queue = [...new Set(emails)];
  const worker = async () => {
    for (let email = queue.pop(); email; email = queue.pop()) {
      const hash = createHash("md5").update(email).digest("hex");
      try {
        const r = await axios.get(`${base}/lists/${audience}/members/${hash}`, {
          auth: { username: "ars-nova", password: apiKey }, timeout: 15_000, validateStatus: () => true,
        });
        if (r.status === 404) joined.set(email, null);
        else if (r.status === 200) {
          const d = (r.data.timestamp_signup || r.data.timestamp_opt || "") as string;
          joined.set(email, d ? new Date(d).toISOString().replace(/\.\d+Z$/, "").replace("T", " ") : "");
        }
      } catch { /* leave unknown */ }
    }
  };
  await Promise.all([worker(), worker(), worker(), worker(), worker()]);
  return joined;
}

// ---------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------

const MakeLinkSchema = z.object({
  site: z.string().min(2).describe("The calendar site or pool, e.g. 'visitdenver', 'yodel', 'cityspark'. Letters and digits only after cleanup; becomes utm_source."),
  project_slug: z.string().regex(/^[a-z0-9-]+$/).describe("The production, e.g. 'sound-and-motion'. Becomes utm_campaign."),
  page_path: z.string().startsWith("/").optional().describe("Landing page path. Default /this-season/<project_slug>/. Must be the event page, not a ticket product."),
  code: z.string().regex(/^[a-z0-9]+$/).optional().describe("Override the short code. Default is initials of the slug with 'and' as n (sound-and-motion -> snm)."),
  group_name: z.string().default(DEFAULT_GROUP_NAME).describe("Redirection group for new links. Created if missing."),
  response_format: ResponseFormatField,
}).strict();
type MakeLinkInput = z.infer<typeof MakeLinkSchema>;

const ReportSchema = z.object({
  project: z.string().optional().describe("Production name as it appears on ticket line items, e.g. 'Sound & Motion'. Case-insensitive."),
  event_ids: z.array(z.number().int().positive()).optional().describe("Only these tickets' events (tc_events ids, the _ans_event_id on order lines)."),
  date_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Orders created on or after this date (YYYY-MM-DD, site time)."),
  date_to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Orders created on or before this date."),
  use_mailchimp: z.boolean().default(true).describe("Also treat anyone on the Mailchimp audience before the order as returning. Needs MAILCHIMP_API_KEY on the server."),
  exclude_test_emails: z.boolean().default(true).describe("Skip orders from @example.com addresses (test purchases)."),
  response_format: ResponseFormatField,
}).strict();
type ReportInput = z.infer<typeof ReportSchema>;

const DAIRY_NOTE = "The Dairy sells the Feb 6 and Feb 7 single tickets, so those nights are not in this site's orders. For them, use the link click counts below plus any tag The Dairy's own ticketing keeps. Site orders cover St. Paul nights and packages.";

async function fetchAll<T>(path: string, params: Record<string, unknown>, maxPages: number): Promise<T[]> {
  const out: T[] = [];
  for (let page = 1; page <= maxPages; page++) {
    const r = await makeApiRequest<T[]>(path, "GET", { ...params, per_page: 100, page });
    out.push(...r.data);
    if (r.data.length < 100) break;
  }
  return out;
}

export function registerCalendarLinkTools(server: McpServer): void {
  server.registerTool(
    "ans_make_calendar_link",
    {
      title: "Make a tracked calendar link",
      description: `Create (or return, if it already exists) the tracked short link for one calendar-listing site: /go/<site>-<code> as a 302 to the event page with utm_source=<site>, utm_medium=calendar, utm_campaign=<project_slug>. Idempotent: a second call returns the existing link and creates nothing. If the path exists but points somewhere different, it is returned with a warning and left unchanged.

Writes to whichever site this connector is configured for (call wp_check_environment first). New links go in the "Calendar links" Redirection group, created if missing.

Args: site, project_slug, page_path (optional), code (optional), group_name (optional), response_format.
Returns: { created, id, path, short_url, target, group_id, hits, warnings }.`,
      inputSchema: MakeLinkSchema.shape,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async (p: MakeLinkInput) => {
      try {
        const site = normaliseSite(p.site);
        if (site.length < 2) return toolError("site must contain at least two letters or digits.");
        const path = linkPath(site, p.project_slug, p.code);
        const target = targetPath(site, p.project_slug, p.page_path);
        const warnings: string[] = [];
        const existing = (await listRedirects(path)).find((r) => r.url.replace(/\/$/, "") === path);
        let out: Record<string, unknown>;
        if (existing) {
          if (targetOf(existing) !== target) warnings.push(`Existing link points to ${targetOf(existing)}, not ${target}. Left unchanged.`);
          if (existing.enabled === false) warnings.push("Existing link is disabled.");
          out = { created: false, id: existing.id, path, target: targetOf(existing), group_id: existing.group_id, hits: existing.hits ?? 0 };
        } else {
          const g = await ensureGroup(p.group_name);
          if (g.warning) warnings.push(g.warning);
          const r = await makeApiRequest<RawRedirect | { item?: RawRedirect }>(`${REDIRECTION_NS}/redirect`, "POST", undefined, {
            url: path, match_type: "url", action_type: "url", action_code: 302, action_data: { url: target },
            group_id: g.id ?? 1, regex: false, enabled: true,
            title: `Calendar link: ${site}, ${p.project_slug}`,
          });
          const made = (r.data as { item?: RawRedirect }).item ?? (r.data as RawRedirect);
          out = { created: true, id: made?.id, path, target, group_id: g.id ?? 1, hits: 0 };
        }
        out.short_url = `${getSiteUrl()}${path}`;
        out.warnings = warnings;
        const text = p.response_format === ResponseFormat.JSON
          ? JSON.stringify(out, null, 2)
          : `${out.created ? "Created" : "Existing"} link: ${out.short_url}\n- target: ${out.target}\n- id ${out.id}, group ${out.group_id}, ${out.hits} hits` +
            (warnings.length ? `\n- warnings: ${warnings.join(" | ")}` : "");
        return toolResult(text, out);
      } catch (error) {
        return toolError(error instanceof Error ? error.message : String(error));
      }
    }
  );

  server.registerTool(
    "ans_sales_by_source",
    {
      title: "Sales by source, per concert",
      description: `Read-only report: orders, tickets and dollars per traffic source per concert, split new vs returning buyers, plus click counts for every /go/ calendar link.

Source = WooCommerce order attribution (utm_source, which holds the referrer host or search engine for untagged visits), else (direct). Counted: processing and completed orders; comps and @example.com test orders are excluded and counted separately.
New = no earlier paid site order for that email AND not on the Mailchimp audience before the order. Returning = repeat buyer or already on the audience. Without MAILCHIMP_API_KEY on the server the split uses order history only, and says so.
IMPORTANT: The Dairy sells the Feb 6 and Feb 7 Sound & Motion single tickets, so site orders do not include those nights. Use the link click counts for them.
Reads whichever site this connector is configured for; nothing is written.

Args: project, event_ids, date_from, date_to, use_mailchimp, exclude_test_emails, response_format.
Returns: { rows, totals_by_source, links, notes }.`,
      inputSchema: ReportSchema.shape,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async (p: ReportInput) => {
      try {
        const notes: string[] = [DAIRY_NOTE];
        const params: Record<string, unknown> = { status: "any", _fields: "id,status,date_created_gmt,billing,line_items,meta_data" };
        if (p.date_from) params.after = `${p.date_from}T00:00:00`;
        if (p.date_to) params.before = `${p.date_to}T23:59:59`;
        const orders = await fetchAll<RawOrder>("wc/v3/orders", params, 50);
        const history = await fetchAll<HistoryOrder>("wc/v3/orders", { status: "any", _fields: "id,status,date_created_gmt,billing" }, 100);
        const first = firstOrderByEmail(history);

        let onList: AggregateOptions["onList"];
        const key = process.env.MAILCHIMP_API_KEY?.trim();
        if (p.use_mailchimp && key) {
          const audience = process.env.MAILCHIMP_AUDIENCE_ID?.trim() || DEFAULT_AUDIENCE;
          const emails = orders.map((o) => (o.billing?.email ?? "").trim().toLowerCase()).filter((e) => e && !(p.exclude_test_emails && isTestEmail(e)));
          const joined = await loadAudience(emails, key, audience);
          notes.push(`Mailchimp audience ${audience} checked for ${joined.size} buyer emails.`);
          onList = (email, orderTime) => {
            const j = joined.get(email);
            if (j === undefined) return undefined;   // lookup failed
            if (j === null) return false;            // not a member
            return j === "" ? true : j < orderTime;  // joined before the order (unknown join date counts as before)
          };
        } else {
          notes.push(p.use_mailchimp
            ? "MAILCHIMP_API_KEY is not set on this server, so new vs returning uses site order history only. List members who never bought count as new."
            : "Mailchimp check turned off; new vs returning uses site order history only.");
        }

        const agg = aggregate(orders, first, { project: p.project, eventIds: p.event_ids, excludeTestEmails: p.exclude_test_emails, onList });
        const totals = new Map<string, { source: string; orders: number; tickets: number; dollars: number }>();
        for (const r of agg.rows) {
          const t = totals.get(r.source) ?? { source: r.source, orders: 0, tickets: 0, dollars: 0 };
          t.orders += r.orders; t.tickets += r.tickets; t.dollars = Math.round((t.dollars + r.dollars) * 100) / 100;
          totals.set(r.source, t);
        }
        const links = (await listRedirects("/go/")).map((r) => ({
          path: r.url, source: /utm_source=([^&]+)/.exec(targetOf(r))?.[1] ?? "", campaign: /utm_campaign=([^&]+)/.exec(targetOf(r))?.[1] ?? "",
          hits: r.hits ?? 0, last_access: r.last_access ?? "",
        }));
        if (agg.excluded_comp_orders) notes.push(`${agg.excluded_comp_orders} comp order(s) excluded.`);
        if (agg.excluded_test_orders) notes.push(`${agg.excluded_test_orders} test order(s) excluded.`);

        const out = { orders_counted: agg.orders_counted, rows: agg.rows, totals_by_source: [...totals.values()].sort((a, b) => b.dollars - a.dollars), links, notes };
        const md = [
          `# Sales by source${p.project ? ` — ${p.project}` : ""}${p.date_from || p.date_to ? ` (${p.date_from ?? "start"} to ${p.date_to ?? "now"})` : ""}`,
          `${agg.orders_counted} orders counted.`, "",
          "| Concert | Source | Orders | Tickets | Dollars | New | Returning |", "|---|---|---:|---:|---:|---:|---:|",
          ...agg.rows.map((r) => `| ${r.concert} | ${r.source} | ${r.orders} | ${r.tickets} | $${r.dollars.toFixed(2)} | ${r.new_orders} | ${r.returning_orders} |`),
          "", "## Link clicks", "| Link | Source | Campaign | Clicks | Last |", "|---|---|---|---:|---|",
          ...links.map((l) => `| ${l.path} | ${l.source} | ${l.campaign} | ${l.hits} | ${l.last_access} |`),
          "", ...notes.map((n) => `- ${n}`),
        ].join("\n");
        return toolResult(p.response_format === ResponseFormat.JSON ? JSON.stringify(out, null, 2) : md, out);
      } catch (error) {
        return toolError(error instanceof Error ? error.message : String(error));
      }
    }
  );
}
