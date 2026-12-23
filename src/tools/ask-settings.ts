/**
 * HUB-107: read and change the Singers Hub Ask settings (ars-nova-assistant).
 *
 * Thin wrappers over the plugin's admin-only route ana/v1/settings/ask. The plugin
 * validates everything again; the checks here only give a clear error before the call.
 * The route reports whether each API key is present, never the key.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { makeApiRequest } from "../services/wp-client.js";
import { toolError, toolResult } from "../services/formatters.js";
import { ResponseFormatField } from "../schemas/common.js";
import { ResponseFormat } from "../types.js";

const ENDPOINT = "ana/v1/settings/ask";

const GetSchema = z.object({
  response_format: ResponseFormatField,
}).strict();

const UpdateSchema = z.object({
  ask_enabled: z.boolean().optional()
    .describe("Show the Ask tab to singers (true) or hide it (false)."),
  ask_provider: z.enum(["claude", "gemini"]).optional()
    .describe("Which model provider Ask uses."),
  model: z.string().min(1).max(64).optional()
    .describe("Model for the provider Ask will use after this call (ask_provider if you send it, otherwise the current one). Claude: claude-sonnet-5-5, claude-haiku-5-5 or claude-opus-5-5. Gemini: an id like gemini-3.8-flash. Stored in that provider's own setting, which the website chat also uses when it runs on the same provider."),
  ask_daily_cap: z.number().int().min(1).max(500).optional()
    .describe("Messages per singer per day, 1 to 500."),
  livestream_singers: z.boolean().optional()
    .describe("ANA-8: singers who sang a concert get its livestream link from the Help Chat (Hub roster; with no roster, the project's groups). Off by default."),
  livestream_inperson_early: z.boolean().optional()
    .describe("ANA-8: in-person tickets open the livestream link before the stream has ended. Off by default: only a livestream ticket does until it ends."),
  livestream_trust_account_email: z.boolean().optional()
    .describe("ANA-8: show the link in chat when the only match is the account email on a guest order. Off by default: it is emailed instead."),
  response_format: ResponseFormatField,
}).strict();
type UpdateInput = z.infer<typeof UpdateSchema>;

/** The request body: only the settings the caller sent, never response_format. */
export function buildAskSettingsBody(params: Partial<UpdateInput>): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  for (const k of ["ask_enabled", "ask_provider", "model", "ask_daily_cap", "livestream_singers", "livestream_inperson_early", "livestream_trust_account_email"] as const) {
    if (params[k] !== undefined) body[k] = params[k];
  }
  return body;
}

function render(title: string, data: unknown, fmt: ResponseFormat | undefined): string {
  return fmt === ResponseFormat.JSON
    ? JSON.stringify(data, null, 2)
    : `# ${title}\n\n\`\`\`json\n${JSON.stringify(data, null, 2)}\n\`\`\``;
}

export function registerAskSettingsTools(server: McpServer): void {
  server.registerTool(
    "wp_get_ask_settings",
    {
      title: "Get Singers Hub Ask settings",
      description: `Read the Ask tab settings of the Ars Nova Assistant plugin on the site this connector points at: ask_enabled, ask_provider, model (for that provider), ask_daily_cap, the livestream link switches (livestream_singers, livestream_inperson_early, livestream_trust_account_email), and whether the API keys are set (claude_key_set, gemini_key_set, provider_key_set: true/false only, never the key). Also returns the allowed Claude models and the site URL. Requires admin. Read-only.`,
      inputSchema: GetSchema.shape,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async (params: z.infer<typeof GetSchema>) => {
      try {
        const r = await makeApiRequest<object>(ENDPOINT, "GET");
        return toolResult(render("Ask settings", r.data, params.response_format), r.data);
      } catch (error) {
        return toolError(error instanceof Error ? error.message : String(error));
      }
    }
  );

  server.registerTool(
    "wp_update_ask_settings",
    {
      title: "Change Singers Hub Ask settings",
      description: `Change the Ask tab settings of the Ars Nova Assistant plugin. Only the fields you send are changed; every other Assistant setting is left exactly as it was. Requires admin. Turning ask_enabled on makes the Ask tab visible to singers on the site this connector points at (it calls the model provider, which costs money per message), so on the LIVE connector do it only when Jonathan has said so. Call wp_check_environment first if unsure which site you are on.

Args:
  - ask_enabled (boolean), ask_provider ('claude' | 'gemini'), model (string, see wp_get_ask_settings for the allowed Claude models), ask_daily_cap (integer 1 to 500). Send at least one.
  - Livestream link switches (ANA-8; the Help Chat and every Assistant door): livestream_singers, livestream_inperson_early, livestream_trust_account_email (booleans).
  - response_format (enum): markdown | json.

Returns: what changed, the values before, and the full settings after (same shape as wp_get_ask_settings).`,
      inputSchema: UpdateSchema.shape,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async (params: UpdateInput) => {
      try {
        const body = buildAskSettingsBody(params);
        if (Object.keys(body).length === 0) {
          return toolError("Nothing to change. Send at least one of: ask_enabled, ask_provider, model, ask_daily_cap, livestream_singers, livestream_inperson_early, livestream_trust_account_email.");
        }
        const r = await makeApiRequest<object>(ENDPOINT, "POST", undefined, body);
        return toolResult(render("Ask settings updated", r.data, params.response_format), r.data);
      } catch (error) {
        return toolError(error instanceof Error ? error.message : String(error));
      }
    }
  );
}
