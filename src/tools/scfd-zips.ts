/**
 * scfd_attendee_zips: the SCFD attendee-ZIP export (TKT-109).
 *
 * Wraps GET ars-nova/v1/comp/attendee-zips (ans-comp-tickets 0.63.2). Read only: it covers web
 * orders, comps, door sales and The Dairy comp table, one row per order line, with date, night,
 * ticket type, seats, source and ZIP. No names, emails or phone numbers.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { makeApiRequest } from "../services/wp-client.js";
import { toolError, toolResult } from "../services/formatters.js";
import { ResponseFormatField } from "../schemas/common.js";
import { ResponseFormat } from "../types.js";

const ScfdSchema = z.object({
  event_ids: z.array(z.number().int().positive()).optional()
    .describe("tc_events ids (the nights) to include. Give this or project_id."),
  project_id: z.number().int().positive().optional()
    .describe("Singers Portal production id; every night of it is included. Give this or event_ids."),
  date_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Only orders created on or after this date (YYYY-MM-DD)."),
  date_to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Only orders created on or before this date (YYYY-MM-DD)."),
  include_csv: z.boolean().optional().describe("Also return the CSV text, ready to save as a .csv file. Default false."),
  response_format: ResponseFormatField,
}).strict();
type ScfdInput = z.infer<typeof ScfdSchema>;

/** The query the route takes. Exported so it can be tested without a network. */
export function buildScfdQuery(p: Pick<ScfdInput, "event_ids" | "project_id" | "date_from" | "date_to" | "include_csv">): Record<string, unknown> {
  const q: Record<string, unknown> = {};
  if (p.event_ids && p.event_ids.length) q.event_ids = p.event_ids.join(",");
  if (p.project_id) q.project_id = p.project_id;
  if (p.date_from) q.date_from = p.date_from;
  if (p.date_to) q.date_to = p.date_to;
  if (p.include_csv) q.format = "csv";
  return q;
}

export function registerScfdZipTools(server: McpServer): void {
  server.registerTool(
    "scfd_attendee_zips",
    {
      title: "SCFD attendee ZIP export",
      description: `Every attendee line for one or more concert nights with the ZIP on file, for SCFD reporting. Covers web orders, comps (staff, singer links, vouchers, CCN, house), door sales and The Dairy comp table. Read only: nothing is written or sent. No names, emails or phone numbers.

Rows: date, event, event_date, ticket_type, qty, source (web | comp-<how> | door-card | door-cash | door-comp | door-free | dairy-comp), zip, zip_status (ok | missing | invalid | non_us), reference (order id, or dairy-<id>).
The summary counts seats with and without a ZIP, overall and per source.
Counted: completed and processing orders only; Dairy claims that are pending, held or sent.
Environment: it reads whichever site this connector is configured for.

Args:
  - event_ids (number[]) or project_id (number): which nights. One is required.
  - date_from, date_to (YYYY-MM-DD): optional order date window.
  - include_csv (boolean): also return the CSV text.
  - response_format (enum): markdown | json.

Returns: { ok, event_ids, columns, summary, rows, filename?, csv? }.`,
      inputSchema: ScfdSchema.shape,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async (params: ScfdInput) => {
      try {
        if (!(params.event_ids && params.event_ids.length) && !params.project_id) {
          return toolError("Give event_ids (the tc_events night ids) or a project_id.");
        }
        const r = await makeApiRequest<{ summary?: Record<string, unknown>; rows?: unknown[] }>(
          "ars-nova/v1/comp/attendee-zips", "GET", buildScfdQuery(params)
        );
        const d = r.data;
        const text = params.response_format === ResponseFormat.JSON
          ? JSON.stringify(d, null, 2)
          : `# SCFD attendee ZIPs\n\nSummary:\n\`\`\`json\n${JSON.stringify(d.summary, null, 2)}\n\`\`\`\n\n${(d.rows ?? []).length} rows returned (use response_format json for them).`;
        return toolResult(text, d as object);
      } catch (error) {
        return toolError(error instanceof Error ? error.message : String(error));
      }
    }
  );
}
