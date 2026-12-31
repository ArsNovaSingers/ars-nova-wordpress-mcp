/**
 * HUB-125: send or resend one singer's Singers Hub invite (ars-nova-singers-portal).
 *
 * Thin wrapper over the plugin's admin-only route ars-nova/v1/portal/singers/invite.
 * The plugin decides what is allowed; nothing here creates a login or an email.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { makeApiRequest } from "../services/wp-client.js";
import { toolError, toolResult } from "../services/formatters.js";
import { ResponseFormatField } from "../schemas/common.js";
import { ResponseFormat } from "../types.js";

const ENDPOINT = "ars-nova/v1/portal/singers/invite";

const Schema = z.object({
  profile_id: z.number().int().positive()
    .describe("Singer profile id (the profile, not the login). One per call."),
  send: z.boolean().default(false)
    .describe("true EMAILS the singer. Omitted or false: dry run, nothing is created, linked or sent."),
  allow_staff_account: z.boolean().optional()
    .describe("Only when the profile's email belongs to a staff or administrator login and that person really is this singer."),
  confirm_production: z.boolean().optional()
    .describe("Required true on the LIVE site, dry runs included. Only when Jonathan has asked for it."),
  response_format: ResponseFormatField,
}).strict();
type Input = z.infer<typeof Schema>;

/** The route's body. Anything but send === true is a dry run. */
export function buildInviteBody(params: Partial<Input>): Record<string, unknown> {
  return {
    id: params.profile_id,
    dry_run: params.send !== true,
    ...(params.allow_staff_account === true ? { allow_staff_account: true } : {}),
    ...(params.confirm_production === true ? { confirm_production: true } : {}),
  };
}

export function registerSingerInviteTool(server: McpServer): void {
  server.registerTool(
    "wp_send_singer_invite",
    {
      title: "Send a singer's Hub invite",
      description: `Send or resend ONE singer's Singers Hub invite: an email with a set-password link. With send: true this EMAILS A REAL PERSON. Without it, it is a dry run that shows the profile, the address, and whether a login would be made or an existing one reused, and changes nothing. Do the dry run first.

It uses the same flow as the "Send / resend portal invite" button in WP Admin. If no login has the profile's email, it makes one (role singer) and links it. If a login already has that email, it REUSES that login, links it to the profile and leaves its role alone. Sending again makes no second login; the older set-password link stops working.

Refused, with nothing changed: a login already linked to another singer profile; a profile already linked to a different login; no or invalid email; a profile in the Trash; a staff or administrator login not linked to a singer (see allow_staff_account).

Returns sent (true or false), user_id, login, roles, linked_profile_id and warnings. sent: true means the site's mailer accepted the email, not that it arrived; the staging site only simulates mail. The set-password link is never returned. Requires admin and ars-nova-singers-portal 1.73.0+.

Args:
  - profile_id (number, required): singer profile id. Find it with ans_rest_call GET ars-nova/v1 portal/singers.
  - send (boolean, default false): true sends the email. false is the dry run.
  - allow_staff_account (boolean, optional): go ahead when the email belongs to a staff login.
  - confirm_production (boolean, optional): must be true on LIVE, dry runs included.
  - response_format (enum): markdown | json.`,
      inputSchema: Schema.shape,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    },
    async (params: Input) => {
      try {
        const r = await makeApiRequest<{ ok?: boolean; message?: string }>(ENDPOINT, "POST", undefined, buildInviteBody(params));
        const text = params.response_format === ResponseFormat.JSON
          ? JSON.stringify(r.data, null, 2)
          : `# Singer invite\n\n${r.data.message ?? ""}\n\n\`\`\`json\n${JSON.stringify(r.data, null, 2)}\n\`\`\``;
        const result = toolResult(text, r.data);
        // The route answers 200 with ok:false when the mailer refused the email.
        return r.data.ok === true ? result : { ...result, isError: true };
      } catch (error) {
        return toolError(error instanceof Error ? error.message : String(error));
      }
    }
  );
}
