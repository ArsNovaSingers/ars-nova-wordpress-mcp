/**
 * wc_update_order_status (MKT-139): change one WooCommerce order's status.
 * Built for cleaning up test orders. Refunds are refused on purpose.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { makeApiRequest } from "../services/wp-client.js";
import { toolError, toolResult } from "../services/formatters.js";
import { ResponseFormatField } from "../schemas/common.js";
import { ResponseFormat } from "../types.js";

export function registerOrderStatusTool(server: McpServer): void {
  server.registerTool(
    "wc_update_order_status",
    {
      title: "Update WooCommerce Order Status",
      description: `Change ONE order's status. Built for cleaning up test orders (cancel order 8551 on staging).
Allowed: cancelled, on-hold, pending, processing, completed. "refunded" and "failed" are refused on
purpose: a refund moves money and belongs in WP Admin. Cancelling returns stock.
Needs confirm_order_id equal to order_id, a guard against typing the wrong order. Reads the order
first and reports the status it had. On the LIVE connector use it only when Jonathan has asked.`,
      inputSchema: {
        order_id: z.number().int().positive().describe("WooCommerce order id."),
        confirm_order_id: z.number().int().positive().describe("Repeat order_id to confirm."),
        status: z.enum(["cancelled", "on-hold", "pending", "processing", "completed"]).describe("New status."),
        note: z.string().max(500).optional().describe("Private order note recording why."),
        response_format: ResponseFormatField,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async (params: { order_id: number; confirm_order_id: number; status: string; note?: string; response_format?: ResponseFormat }) => {
      try {
        if (params.order_id !== params.confirm_order_id) {
          return toolError("confirm_order_id does not match order_id; nothing changed.");
        }
        const before = await makeApiRequest<{ id: number; status: string; total?: string }>(
          `wc/v3/orders/${params.order_id}`, "GET", { _fields: "id,status,total" }
        );
        if (before.data.status === params.status) {
          return toolResult(`Order **#${before.data.id}** is already "${params.status}"; nothing changed.`, { changed: false, order: before.data });
        }
        const r = await makeApiRequest<{ id: number; status: string }>(
          `wc/v3/orders/${params.order_id}`, "PUT", undefined, { status: params.status }
        );
        if (params.note) {
          await makeApiRequest(`wc/v3/orders/${params.order_id}/notes`, "POST", undefined, { note: params.note, customer_note: false });
        }
        const out = { changed: true, order_id: r.data.id, from: before.data.status, to: r.data.status, total: before.data.total };
        const text = params.response_format === ResponseFormat.JSON
          ? JSON.stringify(out, null, 2)
          : `Order **#${out.order_id}** ${out.from} → **${out.to}** (total ${out.total ?? "?"}).`;
        return toolResult(text, out);
      } catch (error) {
        return toolError(error instanceof Error ? error.message : String(error));
      }
    }
  );
}
