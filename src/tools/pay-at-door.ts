/**
 * TKT-105: door_pay_at_door. Pay in Person (cash on delivery) orders at the door.
 *
 * Thin wrapper over the ans-door-sales routes ars-nova/v1/door-collect/... (plugin 0.11.0 on top of ticketing
 * bridge 1.49.0). The plugin does the real checks; this tool picks the route and keeps writes safe:
 *
 *   report    one night: expected, collected by card and cash, still unpaid, one row per order
 *   list_due  the orders on that night that still owe money (from the same report)
 *   status    one order: what is owed, what was collected, who took it
 *   record    mark money taken (cash | card_app). DRY RUN unless dry_run is false. amount must equal what is owed.
 *   undo      take back a wrong record. DRY RUN unless dry_run is false. reason is required.
 *
 * On LIVE the plugin also refuses a write without confirm_production: true.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { makeApiRequest } from "../services/wp-client.js";
import { toolError, toolResult } from "../services/formatters.js";
import { ResponseFormatField } from "../schemas/common.js";
import { ResponseFormat } from "../types.js";

export const PayAtDoorSchema = z.object({
  action: z.enum(["report", "list_due", "status", "record", "undo"])
    .describe("report and list_due need event_id; status, record and undo need order_id."),
  event_id: z.number().int().positive().optional()
    .describe("The performance (tc_events id) for report and list_due."),
  order_id: z.number().int().positive().optional()
    .describe("The WooCommerce order for status, record and undo."),
  method: z.enum(["cash", "card_app"]).optional()
    .describe("record only. cash = cash taken at the door. card_app = the WooCommerce app (Tap to Pay) says Paid."),
  amount: z.number().positive().optional()
    .describe("record only. Must equal what is owed right now (see status); the site refuses a different sum."),
  reason: z.string().min(3).max(300).optional()
    .describe("undo only. Why the record is being taken back; kept in the order note."),
  dry_run: z.boolean().default(true)
    .describe("record and undo: true (default) only shows what would happen. Send false to write."),
  confirm_production: z.boolean().optional()
    .describe("Required on the LIVE site for a real write (dry_run false)."),
  response_format: ResponseFormatField,
}).strict();
export type PayAtDoorInput = z.infer<typeof PayAtDoorSchema>;

export interface PayAtDoorRequest {
  method: "GET" | "POST";
  endpoint: string;
  query?: Record<string, unknown>;
  body?: Record<string, unknown>;
  /** True when the call is a dry run: send nothing that writes, show the status instead. */
  dryRun: boolean;
  /** For dry runs: the read that shows what would change. */
  previewEndpoint?: string;
}

const NS = "ars-nova/v1/door-collect";

/** Pick the route and body for an action, or return an error string. Pure, so it is tested. */
export function buildPayAtDoorRequest(p: PayAtDoorInput): PayAtDoorRequest | string {
  switch (p.action) {
    case "report":
    case "list_due":
      if (!p.event_id) return `${p.action} needs event_id.`;
      return { method: "GET", endpoint: `${NS}/report`, query: { event_id: p.event_id }, dryRun: false };
    case "status":
      if (!p.order_id) return "status needs order_id.";
      return { method: "GET", endpoint: `${NS}/${p.order_id}`, dryRun: false };
    case "record": {
      if (!p.order_id) return "record needs order_id.";
      if (!p.method) return "record needs method (cash or card_app).";
      if (p.amount === undefined) return "record needs amount, the sum owed right now (read it with status first).";
      const body: Record<string, unknown> = { method: p.method, amount: p.amount };
      if (p.confirm_production !== undefined) body.confirm_production = p.confirm_production;
      return { method: "POST", endpoint: `${NS}/${p.order_id}`, body, dryRun: p.dry_run, previewEndpoint: `${NS}/${p.order_id}` };
    }
    case "undo": {
      if (!p.order_id) return "undo needs order_id.";
      if (!p.reason) return "undo needs reason.";
      const body: Record<string, unknown> = { reason: p.reason };
      if (p.confirm_production !== undefined) body.confirm_production = p.confirm_production;
      return { method: "POST", endpoint: `${NS}/${p.order_id}/undo`, body, dryRun: p.dry_run, previewEndpoint: `${NS}/${p.order_id}` };
    }
  }
}

/** list_due: keep only the orders that still owe money. */
export function filterDue(report: { orders?: Array<{ state?: string }> } & Record<string, unknown>): Record<string, unknown> {
  const orders = (report.orders ?? []).filter((o) => o.state === "unpaid");
  return { event_id: report.event_id, unpaid: report.unpaid, unpaid_n: report.unpaid_n, orders };
}

function render(title: string, data: unknown, fmt: ResponseFormat | undefined): string {
  return fmt === ResponseFormat.JSON
    ? JSON.stringify(data, null, 2)
    : `# ${title}\n\n\`\`\`json\n${JSON.stringify(data, null, 2)}\n\`\`\``;
}

export function registerPayAtDoorTools(server: McpServer): void {
  server.registerTool(
    "door_pay_at_door",
    {
      title: "Pay in Person orders at the door",
      description: `Pay in Person (cash on delivery) orders for a performance night, on the site this connector points at. Needs the ticketing bridge 1.49.0 and ans-door-sales 0.11.0. A Pay in Person order cannot be checked in at the door until it is paid; this tool reads and settles that.

Actions:
  - report (event_id): expected total, collected by card and by cash, still unpaid, and one row per order (state unpaid | card | cash).
  - list_due (event_id): only the orders that still owe money, with the amount unpaid.
  - status (order_id): what is owed, the total and refunds, who collected what and when, and the WooCommerce app link.
  - record (order_id, method, amount): mark money taken. method cash = cash in the box; card_app = the WooCommerce app (Tap to Pay) says Paid. amount must equal the sum owed right now. The order status is not changed, so the buyer gets no email. DRY RUN unless dry_run is false.
  - undo (order_id, reason): take back a wrong record. DRY RUN unless dry_run is false. The order note keeps both.

Writes: on the LIVE site a real write also needs confirm_production: true, and only when Jonathan has said so. Staging carries LIVE's mail settings, so a test order must never be a real patron's.

Returns the plugin's JSON.`,
      inputSchema: PayAtDoorSchema.shape,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async (params: PayAtDoorInput) => {
      try {
        const req = buildPayAtDoorRequest(params);
        if (typeof req === "string") return toolError(req);

        if (req.dryRun) {
          const cur = await makeApiRequest<object>(req.previewEndpoint as string, "GET");
          const data = { dry_run: true, would: { action: params.action, ...req.body }, current_status: cur.data, note: "Nothing was written. Send dry_run: false to do it." };
          return toolResult(render("Dry run: pay at the door", data, params.response_format), data);
        }

        const r = await makeApiRequest<object>(req.endpoint, req.method, req.query, req.body);
        const out = params.action === "list_due" ? filterDue(r.data as never) : r.data;
        return toolResult(render(`Pay at the door: ${params.action}`, out, params.response_format), out);
      } catch (error) {
        return toolError(error instanceof Error ? error.message : String(error));
      }
    }
  );
}
