/**
 * TKT-104: settings and preview for the invite-a-friend / share buttons in ticket emails
 * (ars-nova-ticketing-bridge, routes ars-nova/v1/share/*).
 *
 * Thin wrappers over admin-only routes. The preview renders the real WooCommerce email and
 * returns it; it never sends anything. The plugin validates everything again.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { makeApiRequest } from "../services/wp-client.js";
import { toolError, toolResult } from "../services/formatters.js";
import { ResponseFormatField } from "../schemas/common.js";
import { ResponseFormat } from "../types.js";

const SETTINGS = "ars-nova/v1/share/settings";
const PREVIEW = "ars-nova/v1/share/preview";

const GetSchema = z.object({
  response_format: ResponseFormatField,
}).strict();

const UpdateSchema = z.object({
  enabled: z.boolean().optional()
    .describe("Show the share buttons in ticket emails (true) or hide them everywhere (false)."),
  label_invite: z.string().min(1).max(40).optional().describe("Text of the Invite a friend button."),
  label_facebook: z.string().min(1).max(40).optional().describe("Text of the Share on Facebook button."),
  label_instagram: z.string().min(1).max(40).optional().describe("Text of the Share on Instagram button."),
  invite_text: z.string().min(1).max(300).optional()
    .describe("Invite sentence. {event} and {date} are filled in. Never include an address."),
  emails: z.array(z.string()).optional()
    .describe("Which emails carry the block, by WooCommerce email id. Allowed ids are listed by wp_get_email_share_settings (allowed_email_ids)."),
  response_format: ResponseFormatField,
}).strict();
type UpdateInput = z.infer<typeof UpdateSchema>;

const PreviewSchema = z.object({
  order_id: z.number().int().positive().describe("WooCommerce order id to render the email for."),
  email_id: z.string().default("customer_completed_order")
    .describe("WooCommerce email id, e.g. customer_completed_order, customer_processing_order, ans_event_reminder, ans_ticket_moved."),
  include_html: z.boolean().default(false)
    .describe("Return the full rendered email HTML as well (large). Default false returns only the share block and flags."),
  response_format: ResponseFormatField,
}).strict();
type PreviewInput = z.infer<typeof PreviewSchema>;

/** The request body: only the settings the caller sent, never response_format. */
export function buildShareSettingsBody(params: Partial<UpdateInput>): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  for (const k of ["enabled", "label_invite", "label_facebook", "label_instagram", "invite_text", "emails"] as const) {
    if (params[k] !== undefined) body[k] = params[k];
  }
  return body;
}

function render(title: string, data: unknown, fmt: ResponseFormat | undefined): string {
  return fmt === ResponseFormat.JSON
    ? JSON.stringify(data, null, 2)
    : `# ${title}\n\n\`\`\`json\n${JSON.stringify(data, null, 2)}\n\`\`\``;
}

export function registerEmailShareTools(server: McpServer): void {
  server.registerTool(
    "wp_get_email_share_settings",
    {
      title: "Get ticket-email share button settings",
      description: `Read the settings of the invite-a-friend / share buttons in ticket emails (ars-nova-ticketing-bridge, TKT-104): enabled, the three button labels, the invite text, which emails carry the block, and the email ids that may carry it. Requires admin. Read-only.`,
      inputSchema: GetSchema.shape,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async (params: z.infer<typeof GetSchema>) => {
      try {
        const r = await makeApiRequest<object>(SETTINGS, "GET");
        return toolResult(render("Email share settings", r.data, params.response_format), r.data);
      } catch (error) {
        return toolError(error instanceof Error ? error.message : String(error));
      }
    }
  );

  server.registerTool(
    "wp_update_email_share_settings",
    {
      title: "Change ticket-email share button settings",
      description: `Change the share button settings. Only the fields you send are changed. This changes the emails real patrons receive on the site this connector points at, so on the LIVE connector do it only when Jonathan has said so. Call wp_check_environment first if unsure which site you are on.

Args: enabled (boolean), label_invite, label_facebook, label_instagram (strings, max 40), invite_text (string, max 300, {event} and {date} are filled in), emails (array of WooCommerce email ids). Send at least one.

Returns: what changed and the full settings after.`,
      inputSchema: UpdateSchema.shape,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async (params: UpdateInput) => {
      try {
        const body = buildShareSettingsBody(params);
        if (Object.keys(body).length === 0) {
          return toolError("Nothing to change. Send at least one of: enabled, label_invite, label_facebook, label_instagram, invite_text, emails.");
        }
        const r = await makeApiRequest<object>(SETTINGS, "POST", undefined, body);
        return toolResult(render("Email share settings updated", r.data, params.response_format), r.data);
      } catch (error) {
        return toolError(error instanceof Error ? error.message : String(error));
      }
    }
  );

  server.registerTool(
    "wp_preview_email_share",
    {
      title: "Preview the share block in a ticket email (sends nothing)",
      description: `Render the real WooCommerce email for an order and show whether the share block appears, the block itself (HTML and plain text) and how many blocks the email holds. NOTHING IS SENT: this only renders. Requires admin. By default the full email HTML is left out because it is large; set include_html to get it. The full HTML can contain ticket download links, so do not paste it anywhere public.`,
      inputSchema: PreviewSchema.shape,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async (params: PreviewInput) => {
      try {
        const r = await makeApiRequest<Record<string, unknown>>(
          PREVIEW, "GET", { order_id: params.order_id, email_id: params.email_id }
        );
        const data = { ...r.data };
        if (!params.include_html) delete data.html;
        return toolResult(render("Email share preview (nothing sent)", data, params.response_format), data);
      } catch (error) {
        return toolError(error instanceof Error ? error.message : String(error));
      }
    }
  );
}
