/**
 * concert_reminders: "Know before you go" info, the ticket-holder page (TKT-115) and the
 * concert reminder (TKT-111).
 *
 * Wraps ars-nova/v1/kbyg/* in ars-nova-ticketing-bridge 1.50+ (send_at needs 1.52; page, set_page, doors and summary need the TKT-115 page release). One tool, one `action`:
 *   get_info / set_info  - the per-performance fields (or the production default)
 *   page / set_page      - the public page at <concert page>/know-before-you-go/ and its on/off mode
 *   preview              - the reminder email as a ticket holder would get it (nothing sent)
 *   status               - who got it, who did not, what is scheduled
 *   send                 - send to unsent holders, or resend one order. dry_run defaults to TRUE;
 *                          on the live site the server refuses a real send without confirm_production.
 *   test_send            - one copy to an address you name (not logged)
 *   run                  - run a performance's T-24h job now (inside its window only)
 *   backfill / engine / mark_manual - turn-on and Dec 13 "sent by hand" controls
 * The production guard is enforced by WordPress; this tool only passes confirm_production through.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { makeApiRequest } from "../services/wp-client.js";
import { toolError, toolResult } from "../services/formatters.js";
import { ResponseFormatField } from "../schemas/common.js";
import { ResponseFormat } from "../types.js";

export const FIELD_KEYS = ["arrive", "directions", "parking", "accessible", "note", "livestream", "details_url", "doors", "summary"] as const;

const Actions = ["get_info", "set_info", "page", "set_page", "preview", "status", "send", "test_send", "run", "backfill", "engine", "mark_manual"] as const;

const ConcertRemindersSchema = z.object({
  action: z.enum(Actions).describe("What to do. See the tool description."),
  event_id: z.number().int().positive().optional().describe("The performance (tc_events id). Required except for status (optional), page and set_page (production_id works too), backfill and engine."),
  order_id: z.number().int().positive().optional().describe("send: resend this one order only. preview/test_send: render for this order."),
  scope: z.enum(["event", "production"]).optional().describe("set_info: write this performance (default) or its production's default."),
  arrive: z.string().optional().describe("set_info: arrival text. Empty string clears it."),
  directions: z.string().optional().describe("set_info: getting-there text. Empty string clears it."),
  parking: z.string().optional().describe("set_info: parking text. Empty string clears it."),
  accessible: z.string().optional().describe("set_info: accessible entrance text. Empty string clears it."),
  note: z.string().optional().describe("set_info: good-to-know note. Empty string clears it."),
  livestream: z.string().optional().describe("set_info: livestream note. Empty string clears it."),
  details_url: z.string().optional().describe("set_info: full web address for the emails' \"View concert details\" link. Empty string clears it, and the link goes to the ticket-holder page."),
  doors: z.string().optional().describe("set_info: doors text for the ticket-holder page, e.g. 'Doors open at 7:00 PM.' Empty string clears it."),
  summary: z.string().optional().describe("set_info with scope production: the short text about the concert on the ticket-holder page. Empty string clears it, and the concert page's excerpt is used."),
  send_at: z.string().optional().describe("set_info: this performance's own reminder send time, 'YYYY-MM-DD HH:MM' Mountain time. Empty string goes back to the shared lead time. Needs confirm_production on the live site."),
  production_id: z.number().int().positive().optional().describe("page/set_page: the production (event category id) instead of event_id."),
  mode: z.enum(["auto", "generated", "off"]).optional().describe("set_page: auto = a hand-written page at the address wins, else the generated page; generated = the generated page even over a hand-written one; off = none."),
  enabled: z.boolean().optional().describe("set_info: switch the reminder on/off for this performance."),
  to: z.string().email().optional().describe("test_send: the address to send the one copy to."),
  include_html: z.boolean().optional().describe("preview/page: also return the full HTML. Default false."),
  dry_run: z.boolean().optional().describe("send/run/backfill: list what would happen without sending. Default TRUE."),
  force: z.boolean().optional().describe("send with order_id: resend even if already sent."),
  engine_on: z.boolean().optional().describe("engine: true turns the reminder engine on (and runs the backfill), false turns it off."),
  note_text: z.string().optional().describe("mark_manual: the note recorded, e.g. 'Sent by hand Dec 12'."),
  confirm_production: z.boolean().optional().describe("Required true for any real send, engine change, mark_manual, send_at or set_page on the LIVE site."),
  response_format: ResponseFormatField,
}).strict();
type ConcertRemindersInput = z.infer<typeof ConcertRemindersSchema>;

export interface PlannedRequest {
  endpoint: string;
  method: "GET" | "POST";
  params?: Record<string, unknown>;
  body?: Record<string, unknown>;
}

/** Map an action to the WordPress request. Exported for tests; throws on missing input. */
export function planRequest(p: Partial<ConcertRemindersInput> & { action: ConcertRemindersInput["action"] }): PlannedRequest {
  const needEvent = (): number => {
    if (!p.event_id) throw new Error(`${p.action} needs event_id (the tc_events id of the performance).`);
    return p.event_id;
  };
  const confirm = p.confirm_production === true ? { confirm_production: true } : {};
  const dry = { dry_run: p.dry_run !== false };
  switch (p.action) {
    case "get_info":
      return { endpoint: `ars-nova/v1/kbyg/event/${needEvent()}`, method: "GET" };
    case "set_info": {
      const id = needEvent();
      const body: Record<string, unknown> = { scope: p.scope ?? "event" };
      for (const k of FIELD_KEYS) if (p[k] !== undefined) body[k] = p[k];
      if (p.enabled !== undefined) body.enabled = p.enabled;
      if (p.send_at !== undefined) Object.assign(body, { send_at: p.send_at }, confirm);
      if (Object.keys(body).length === 1) throw new Error(`set_info needs at least one field (${FIELD_KEYS.join(", ")}), enabled or send_at.`);
      if (p.summary !== undefined && p.scope !== "production") throw new Error("summary belongs to the whole production: use scope production.");
      return { endpoint: `ars-nova/v1/kbyg/event/${id}`, method: "POST", body };
    }
    case "page":
      return {
        endpoint: "ars-nova/v1/kbyg/page",
        method: "GET",
        params: {
          ...(p.production_id ? { production_id: p.production_id } : p.event_id ? { event_id: p.event_id } : {}),
          ...(p.include_html ? { include_html: true } : {}),
        },
      };
    case "set_page":
      if (!p.mode) throw new Error("set_page needs mode (auto, generated or off).");
      return { endpoint: "ars-nova/v1/kbyg/page", method: "POST", body: { ...(p.production_id ? { production_id: p.production_id } : { event_id: needEvent() }), mode: p.mode, ...confirm } };
    case "preview":
      return { endpoint: "ars-nova/v1/kbyg/preview", method: "POST", body: { event_id: needEvent(), ...(p.order_id ? { order_id: p.order_id } : {}), include_html: p.include_html === true } };
    case "status":
      return { endpoint: "ars-nova/v1/kbyg/status", method: "GET", params: p.event_id ? { event_id: p.event_id } : {} };
    case "send":
      return { endpoint: "ars-nova/v1/kbyg/send", method: "POST", body: { event_id: needEvent(), ...(p.order_id ? { order_id: p.order_id } : {}), ...dry, ...(p.force ? { force: true } : {}), ...confirm } };
    case "test_send":
      if (!p.to) throw new Error("test_send needs `to`, the one address to send the copy to.");
      return { endpoint: "ars-nova/v1/kbyg/test-send", method: "POST", body: { event_id: needEvent(), to: p.to, ...(p.order_id ? { order_id: p.order_id } : {}) } };
    case "run":
      return { endpoint: "ars-nova/v1/kbyg/run", method: "POST", body: { event_id: needEvent(), ...dry, ...confirm } };
    case "backfill":
      return { endpoint: "ars-nova/v1/kbyg/backfill", method: "POST", body: { ...dry, ...confirm } };
    case "engine":
      if (p.engine_on === undefined) throw new Error("engine needs engine_on (true or false).");
      return { endpoint: "ars-nova/v1/kbyg/settings", method: "POST", body: { engine: p.engine_on, ...confirm } };
    case "mark_manual":
      return { endpoint: "ars-nova/v1/kbyg/mark-manual", method: "POST", body: { event_id: needEvent(), note: p.note_text ?? "sent by hand", ...confirm } };
  }
}

export function registerConcertReminderTools(server: McpServer): void {
  server.registerTool(
    "concert_reminders",
    {
      title: "Concert reminders (know before you go)",
      description: `The "know before you go" info for each performance and the automatic reminder email, sent 24 hours before it or at the performance's own send_at (America/Denver). One job per performance sends to every ticket holder; a ticket issued later is sent right away; nothing after the start. Every holder gets it at most once (log unique per order + performance + email).

Actions:
  - get_info (event_id): the fields and where each came from (performance, production, venue, default).
  - set_info (event_id, scope?, arrive?, directions?, parking?, accessible?, note?, livestream?, details_url?, doors?, summary?, enabled?, send_at?, confirm_production?): write fields. scope "production" writes the production default (summary is production only). Empty string clears a field. send_at moves this performance's reminder.
  - page (event_id or production_id, include_html?): the public ticket-holder page at <concert page>/know-before-you-go/: its address, whether the generated or a hand-written page answers there, its facts, what is missing, and any text withheld because it held a private address or viewing link. With no id: every production's page.
  - set_page (event_id or production_id, mode, confirm_production?): auto, generated or off.
  - preview (event_id, order_id?, include_html?): the email as a holder sees it. Sends nothing.
  - status (event_id?): who got it, who did not, failures, what is scheduled. Without event_id: every upcoming performance.
  - send (event_id, order_id?, dry_run?, force?, confirm_production?): send to every unsent holder, or resend one order. dry_run defaults to TRUE.
  - test_send (event_id, to, order_id?): one copy to one address. Not logged.
  - run (event_id, dry_run?, confirm_production?): run the T-24h job now (only inside its window).
  - backfill (dry_run?, confirm_production?): schedule every upcoming performance's job; send any already inside its window.
  - engine (engine_on, confirm_production?): turn the engine on or off.
  - mark_manual (event_id, note_text?, confirm_production?): record the reminder as sent by hand for everyone holding a ticket now.

SAFETY: on the live site a real send, run, backfill, engine change, mark_manual, send_at or set_page is refused unless confirm_production is true. On staging every email goes only to jon@arsnovasingers.org whatever the recipient.

Returns the WordPress JSON for the action.`,
      inputSchema: ConcertRemindersSchema.shape,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async (params: ConcertRemindersInput) => {
      try {
        const req = planRequest(params);
        const r = await makeApiRequest<Record<string, unknown>>(req.endpoint, req.method, req.params, req.body);
        const d = r.data;
        const text = params.response_format === ResponseFormat.JSON
          ? JSON.stringify(d, null, 2)
          : `# concert_reminders: ${params.action}\n\n\`\`\`json\n${JSON.stringify(d, null, 2)}\n\`\`\``;
        return toolResult(text, d as object);
      } catch (error) {
        return toolError(error instanceof Error ? error.message : String(error));
      }
    }
  );
}
