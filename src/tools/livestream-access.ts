/**
 * ANA-8: who may have each concert livestream link (ars-nova-assistant).
 *
 * Thin wrapper over the plugin's admin-only route ana/v1/livestream/access.
 * Read-only. The route never returns a viewing link, only whether one is set.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { makeApiRequest } from "../services/wp-client.js";
import { toolError, toolResult } from "../services/formatters.js";
import { ResponseFormatField } from "../schemas/common.js";
import { ResponseFormat } from "../types.js";

const ENDPOINT = "ana/v1/livestream/access";

const Schema = z.object({
  concert: z.string().max(100).optional()
    .describe("Part of a concert name, e.g. 'Darkness'. Omit for every concert with a livestream."),
  email: z.string().email().max(191).optional()
    .describe("One person's email: yes or no for each stream and why. The answer masks the address."),
  response_format: ResponseFormatField,
}).strict();
type Input = z.infer<typeof Schema>;

/** Query string: only what was sent, never response_format. */
export function buildLivestreamQuery(params: Partial<Input>): Record<string, string> {
  const q: Record<string, string> = {};
  if (params.concert && params.concert.trim() !== "") q.concert = params.concert.trim();
  if (params.email && params.email.trim() !== "") q.email = params.email.trim();
  return q;
}

export function registerLivestreamAccessTools(server: McpServer): void {
  server.registerTool(
    "wp_livestream_access",
    {
      title: "Livestream link access (Help Chat)",
      description: `Read who may get each concert's livestream link from the Ars Nova Help Chat (ars-nova-assistant 0.10.0+, action livestream_link). Lists every livestream night with its date, whether it has ended, whether a viewing link is set (true/false, never the link), whether the livestream is on sale and its price, whether the concert is sold by another box office, and how many people each rule lets in: livestream ticket holders, in-person ticket holders (they get it once the stream ends), attended only (door check-in on an unpaid order), and singers (Hub roster, or the project's groups as a fallback; counted only, the switch says whether it applies). With email: yes or no per stream and why. Also returns the three switches (change them with wp_update_ask_settings). Requires admin. Read-only.

Args:
  - concert (string, optional): part of a concert name.
  - email (string, optional): one person's address to check.
  - response_format (enum): markdown | json.`,
      inputSchema: Schema.shape,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async (params: Input) => {
      try {
        const r = await makeApiRequest<object>(ENDPOINT, "GET", buildLivestreamQuery(params));
        const text = params.response_format === ResponseFormat.JSON
          ? JSON.stringify(r.data, null, 2)
          : `# Livestream link access\n\n\`\`\`json\n${JSON.stringify(r.data, null, 2)}\n\`\`\``;
        return toolResult(text, r.data);
      } catch (error) {
        return toolError(error instanceof Error ? error.message : String(error));
      }
    }
  );
}
