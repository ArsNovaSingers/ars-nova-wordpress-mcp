/**
 * CCN join links: ccn_join_link and ccn_join_report.
 *
 * Thin read-only wrappers over two admin-only routes in ccn-core (ccn/v1), v0.3.18:
 *   GET ccn/v1/org/{slug}/join-link    the /{group}/join/ link a director forwards
 *   GET ccn/v1/org/{slug}/join-report  who joined that group, who claimed a ticket code, which night
 * They only exist on the Colorado Choral Network sites; any other site answers 404.
 * Neither tool changes anything, and the report never returns ticket codes.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { makeApiRequest } from "../services/wp-client.js";
import { toolError, toolResult } from "../services/formatters.js";
import { ResponseFormatField } from "../schemas/common.js";
import { ResponseFormat } from "../types.js";

const SLUG = z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "Use the group's address name, e.g. alpine-chorale.")
  .describe("The group's slug (the part after choralnetwork.org/), e.g. 'alpine-chorale'.");

const LinkSchema = z.object({
  slug: SLUG,
  concert: z.string().regex(/^[a-z0-9][a-z0-9-]*$/).optional()
    .describe("Optional concert slug to preselect a night on the page (adds ?concert=). Must be an upcoming concert that offers ticket codes."),
  response_format: ResponseFormatField,
}).strict();

const ReportSchema = z.object({
  slug: SLUG,
  response_format: ResponseFormatField,
}).strict();

/** The REST path for a group's join route. Exported for the test. */
export function joinRoute(slug: string, route: "join-link" | "join-report"): string {
  return `ccn/v1/org/${encodeURIComponent(slug)}/${route}`;
}

function render(title: string, data: unknown, fmt: ResponseFormat | undefined): string {
  return fmt === ResponseFormat.JSON
    ? JSON.stringify(data, null, 2)
    : `# ${title}\n\n\`\`\`json\n${JSON.stringify(data, null, 2)}\n\`\`\``;
}

export function registerCcnJoinTools(server: McpServer): void {
  server.registerTool(
    "ccn_join_link",
    {
      title: "Get a group's CCN join link",
      description: `Get the join link for a Colorado Choral Network group: https://<site>/{slug}/join/ (optionally with ?concert=<night>). A director forwards one link; the singer joins the group and claims a free ticket code for a night in one form, unless they untick the box. Also lists the nights that currently offer ticket codes, with codes left. Requires admin. Read-only. Only works on the CCN connectors (other sites return 404). Call wp_check_environment first if unsure whether you are on STAGING or LIVE: the link points at whichever site this connector is configured for.

Args:
  - slug (string): the group's slug, e.g. 'alpine-chorale'. Required.
  - concert (string): optional concert slug to preselect a night.
  - response_format (enum): markdown | json.

Returns: { group, url, concert, nights[] }.`,
      inputSchema: LinkSchema.shape,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async (params: z.infer<typeof LinkSchema>) => {
      try {
        const r = await makeApiRequest<object>(joinRoute(params.slug, "join-link"), "GET", params.concert ? { concert: params.concert } : undefined);
        return toolResult(render("CCN join link", r.data, params.response_format), r.data);
      } catch (error) {
        return toolError(error instanceof Error ? error.message : String(error));
      }
    }
  );

  server.registerTool(
    "ccn_join_report",
    {
      title: "Report on a group's CCN join link",
      description: `Report for a Colorado Choral Network group: how many singers joined, how many of them claimed a free ticket code, and which night each claimed, plus counts per night and how many joined through the join link. Lists each person (name, email, joined date, claimed yes/no, night). Never returns ticket codes. Requires admin. Read-only. Contains singers' names and emails: do not paste it anywhere public. Only works on the CCN connectors (other sites return 404).

Args:
  - slug (string): the group's slug. Required.
  - response_format (enum): markdown | json.

Returns: { group, joined, claimed, via_join_link, by_night, people[] }.`,
      inputSchema: ReportSchema.shape,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async (params: z.infer<typeof ReportSchema>) => {
      try {
        const r = await makeApiRequest<object>(joinRoute(params.slug, "join-report"), "GET");
        return toolResult(render("CCN join report", r.data, params.response_format), r.data);
      } catch (error) {
        return toolError(error instanceof Error ? error.message : String(error));
      }
    }
  );
}
