/**
 * concert_reminders: "Know before you go" info and the T-24h concert reminder (TKT-111).
 *
 * Wraps ars-nova/v1/kbyg/* in ars-nova-ticketing-bridge 1.50+. One tool, one `action`:
 *   get_info / set_info  - the per-performance fields (or the production default)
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

export const FIELD_KEYS = ["arrive", "directions", "parking", "accessible", "note", "livestream"] as const;

const Actions = ["get_info", "set_info", "preview", "status", "send", "test_send", "run", "backfill", "engine", "mark_manual"] as const;

const ConcertRemindersSchema = z.object({
  action: z.enum(Actions).describe("What to do. See the tool description."),
  event_id: z.number().int().positive().optional().describe("The performance (tc_events id). Required except for status (optional), backfill and engine."),
  order_id: z.number().int().positive().optional().describe("send: resend this one order only. preview/test_send: render for this order."),
  scope: z.enum(["event", "production"]).optional().describe("set_info: write this performance (default) or its production's default."),
  arrive: z.string().optional().describe("set_info: arrival text. Empty string clears it."),
  directions: z.string().optional().describe("set_info: getting-there text. Empty string clears it."),
  parking: z.string().optional().describe("set_info: parking text. Empty string clears it."),
  accessible: z.string().optional().describe("set_info: accessible entrance text. Empty string clears it."),
  note: z.string().optional().describe("set_info: good-to-know note. Empty string clears it."),
  livestream: z.string().optional().describe("set_info: livestream note. Empty string clears it."),
  enabled: z.boolean().optional().describe("set_info: switch the reminder on/off for this performance."),
  to: z.string().email().optional().describe("test_send: the address to send the one copy to."),
  include_html: z.boolean().optional().describe("preview: also return the full HTML. Default false."),
  dry_run: z.boolean().optional().describe("send/run/backfill: list what would happen without sending. Default TRUE."),
  force: z.boolean().optional().describe("send with order_id: resend even if already sent."),
  engine_on: z.boolean().optional().describe("engine: true turns the reminder engine on (and runs the backfill), false turns it off."),
  note_text: z.string().optional().describe("mark_manual: the note recorded, e.g. 'Sent by hand Dec 12'."),
  confirm_production: z.boolean().optional().describe("Required true for any real send, engine change or mark_manual on the LIVE site."),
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
      if (Object.keys(body).length === 1) throw new Error("set_info needs at least one field (arrive, directions, parking, accessible, note, livestream) or enabled.");
      return { endpoint: `ars-nova/v1/kbyg/event/${id}`, method: "POST", body };
    }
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
      description: `The "know before you go" info for each performance and the automatic reminder email sent 24 hours before it (America/Denver). One job per performance at T-24h sends to every ticket holder; a ticket issued later is sent right away; nothing after the start. Every holder gets it at most once (log unique per order + performance + email).

Actions:
  - get_info (event_id): the fields and where each came from (performance, production, venue, default).
  - set_info (event_id, scope?, arrive?, directions?, parking?, accessible?, note?, livestream?, enabled?): write fields. scope "production" writes the production default. Empty string clears a field.
  - preview (event_id, order_id?, include_html?): the email as a holder sees it. Sends nothing.
  - status (event_id?): who got it, who did not, failures, what is scheduled. Without event_id: every upcoming performance.
  - send (event_id, order_id?, dry_run?, force?, confirm_production?): send to every unsent holder, or resend one order. dry_run defaults to TRUE.
  - test_send (event_id, to, order_id?): one copy to one address. Not logged.
  - run (event_id, dry_run?, confirm_production?): run the T-24h job now (only inside its window).
  - backfill (dry_run?, confirm_production?): schedule every upcoming performance's job; send any already inside its window.
  - engine (engine_on, confirm_production?): turn the engine on or off.
  - mark_manual (event_id, note_text?, confirm_production?): record the reminder as sent by hand for everyone holding a ticket now.

SAFETY: on the live site a real send, run, backfill, engine change or mark_manual is refused unless confirm_production is true. On staging every email goes only to jon@arsnovasingers.org whatever the recipient.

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
