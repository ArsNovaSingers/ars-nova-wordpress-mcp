/**
 * comp_void_voucher: make an Ars Nova comp voucher stop working (CCN-36).
 *
 * Wraps POST ars-nova/v1/comp/passes/void (ans-comp-tickets 0.62.0). The Colorado Choral
 * Network puts a cancelled singer's code back in its pool, which is only safe once the
 * voucher behind that code is dead. A voucher with tickets already claimed is refused by the
 * site (409); this tool never voids tickets.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { makeApiRequest } from "../services/wp-client.js";
import { toolError, toolResult } from "../services/formatters.js";
import { ResponseFormatField } from "../schemas/common.js";
import { ResponseFormat } from "../types.js";

const VoidSchema = z.object({
  code: z.string().min(1)
    .describe("The voucher code, e.g. 'V5T6KMRM' (8 characters; spaces and dashes are ignored). Not the printed number."),
  reason: z.string().min(3).max(190)
    .describe("Why it is being voided. Required; the site records it. e.g. 'CCN-36: singer cancelled their seat'."),
  confirm_production: z.boolean().optional()
    .describe("Required by the site when this connector is on LIVE. Leave out on STAGING."),
  response_format: ResponseFormatField,
}).strict();
type VoidInput = z.infer<typeof VoidSchema>;

/** The JSON body the route takes. Exported so it can be tested without a network. */
export function buildVoidBody(p: Pick<VoidInput, "code" | "reason" | "confirm_production">): Record<string, unknown> {
  const body: Record<string, unknown> = {
    code: p.code.replace(/[^A-Za-z0-9]/g, "").toUpperCase(),
    reason: p.reason.trim(),
  };
  if (p.confirm_production) body.confirm_production = true;
  return body;
}

export function registerCompVoidTools(server: McpServer): void {
  server.registerTool(
    "comp_void_voucher",
    {
      title: "Void an Ars Nova comp voucher",
      description: `Make one comp voucher stop working, by its code. The voucher page then says its tickets are claimed, and nobody can claim a seat on it.

Safe to repeat: a voucher already voided answers ok with already: true.
A voucher with any ticket already claimed is refused (HTTP 409, code ans_comp_pass_claimed) and left as it is; this tool never voids tickets or orders.
Environment: it acts on whichever site this connector is configured for. Call wp_check_environment first. On LIVE, pass confirm_production: true and only with the owner's yes.

Args:
  - code (string): the 8-character voucher code. Required.
  - reason (string): why. Required.
  - confirm_production (boolean): LIVE only.
  - response_format (enum): markdown | json.

Returns: { ok, voided, already, number, code, void_reason, voided_at }.`,
      inputSchema: VoidSchema.shape,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async (params: VoidInput) => {
      try {
        const body = buildVoidBody(params);
        if (String(body.code).length !== 8) {
          return toolError(`"${params.code}" is not a voucher code (it should be 8 letters and digits).`);
        }
        const r = await makeApiRequest<object>("ars-nova/v1/comp/passes/void", "POST", {}, body);
        const text = params.response_format === ResponseFormat.JSON
          ? JSON.stringify(r.data, null, 2)
          : `# Voucher ${body.code} voided\n\n\`\`\`json\n${JSON.stringify(r.data, null, 2)}\n\`\`\``;
        return toolResult(text, r.data);
      } catch (error) {
        return toolError(error instanceof Error ? error.message : String(error));
      }
    }
  );
}
