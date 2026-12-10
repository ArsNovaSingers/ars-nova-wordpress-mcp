/**
 * CCN-45: run the Colorado Choral Network member newsletter (ccn-core includes/newsletter.php).
 *
 * Thin wrappers over the plugin's admin-only routes under ccn/v1/newsletter. The plugin checks
 * everything again; the checks here only give a clear error before the call. Mailchimp does the
 * sending; the site decides who gets what. Only the CCN connectors have these routes.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { makeApiRequest } from "../services/wp-client.js";
import { toolError, toolResult } from "../services/formatters.js";
import { ResponseFormatField } from "../schemas/common.js";
import { ResponseFormat } from "../types.js";

const BASE = "ccn/v1/newsletter/admin";

const IssueFreq = z.enum(["instant", "daily", "weekly"])
  .describe("Which issue: 'instant' (each new concert), 'daily' or 'weekly'.");

const StatusSchema = z.object({
  response_format: ResponseFormatField,
}).strict();

const PreviewSchema = z.object({
  freq: IssueFreq,
  response_format: ResponseFormatField,
}).strict();

const SettingsSchema = z.object({
  enabled: z.boolean().optional()
    .describe("Run the hourly schedule (true) or pause it (false). Turning it on for LIVE needs confirm_production."),
  list_id: z.string().regex(/^[a-z0-9]{6,20}$/).optional()
    .describe("Mailchimp audience id. Off Live the site refuses the real audiences."),
  default_freq: z.enum(["instant", "daily", "weekly", "off"]).optional()
    .describe("Where singers start until they choose."),
  daily_hour: z.number().int().min(0).max(23).optional().describe("Colorado hour for the daily issue."),
  weekly_day: z.number().int().min(1).max(7).optional().describe("1 = Monday ... 7 = Sunday."),
  weekly_hour: z.number().int().min(0).max(23).optional().describe("Colorado hour for the weekly issue."),
  min_age_minutes: z.number().int().min(0).max(1440).optional()
    .describe("How long a new concert waits before the 'each new concert' issue mails it."),
  test_email: z.string().email().optional().describe("Where test issues go."),
  from_name: z.string().min(1).max(80).optional(),
  reply_to: z.string().email().optional(),
  sync_batch: z.number().int().min(1).max(1000).optional().describe("Singers synced to Mailchimp per run."),
  confirm_production: z.boolean().optional()
    .describe("Needed to turn the newsletter on for LIVE. Send only when Jonathan has said so."),
  response_format: ResponseFormatField,
}).strict();
type SettingsInput = z.infer<typeof SettingsSchema>;

const MemberSchema = z.object({
  email: z.string().email().describe("The singer's email."),
  freq: z.enum(["instant", "daily", "weekly", "off"]).optional()
    .describe("Set their choice. Leave out to only read it."),
  response_format: ResponseFormatField,
}).strict();

const RunSchema = z.object({
  action: z.enum(["sync", "test", "send"])
    .describe("'sync' copies singers and choices to Mailchimp (no email). 'test' sends this issue to the test address only. 'send' emails everyone on that frequency."),
  freq: IssueFreq.optional().describe("Needed for test and send."),
  limit: z.number().int().min(1).max(1000).optional().describe("sync only: most singers to sync this call."),
  confirm: z.boolean().optional().describe("send only: must be true."),
  confirm_production: z.boolean().optional()
    .describe("send on LIVE only: must be true. Send only when Jonathan has said yes to this send."),
  force: z.boolean().optional().describe("send only: send daily even with nothing new (never sends an empty issue)."),
  response_format: ResponseFormatField,
}).strict();
type RunInput = z.infer<typeof RunSchema>;

const SETTING_KEYS = [
  "enabled", "list_id", "default_freq", "daily_hour", "weekly_day", "weekly_hour",
  "min_age_minutes", "test_email", "from_name", "reply_to", "sync_batch",
] as const;

/** The settings body: only the settings the caller sent, plus confirm_production when sent. */
export function buildNewsletterSettingsBody(params: Partial<SettingsInput>): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  for (const k of SETTING_KEYS) {
    if (params[k] !== undefined) body[k] = params[k];
  }
  if (Object.keys(body).length && params.confirm_production !== undefined) body.confirm_production = params.confirm_production;
  return body;
}

/** The route and body for a run, or an error message when the arguments don't fit the action. */
export function buildNewsletterRun(params: Partial<RunInput>): { path: string; body: Record<string, unknown> } | { error: string } {
  switch (params.action) {
    case "sync":
      return { path: `${BASE}/sync`, body: params.limit ? { limit: params.limit } : {} };
    case "test":
      if (!params.freq) return { error: "test needs freq: instant, daily or weekly." };
      return { path: `${BASE}/test`, body: { freq: params.freq } };
    case "send": {
      if (!params.freq) return { error: "send needs freq: instant, daily or weekly." };
      if (params.confirm !== true) return { error: "send emails real people on that frequency. Send confirm: true to go ahead." };
      const body: Record<string, unknown> = { freq: params.freq, confirm: true };
      if (params.confirm_production) body.confirm_production = true;
      if (params.force) body.force = true;
      return { path: `${BASE}/send`, body };
    }
    default:
      return { error: "action must be sync, test or send." };
  }
}

function render(title: string, data: unknown, fmt: ResponseFormat | undefined): string {
  return fmt === ResponseFormat.JSON
    ? JSON.stringify(data, null, 2)
    : `# ${title}\n\n\`\`\`json\n${JSON.stringify(data, null, 2)}\n\`\`\``;
}

function fail(error: unknown) {
  return toolError(error instanceof Error ? error.message : String(error));
}

export function registerCcnNewsletterTools(server: McpServer): void {
  server.registerTool(
    "ccn_newsletter_status",
    {
      title: "CCN newsletter: status",
      description: `Colorado Choral Network sites only. Read the member newsletter: settings, whether the Mailchimp key and audience are set, how many singers chose each frequency (instant, daily, weekly, off), sync state, the concerts open now, what each issue would send next, and the last 15 sends and tests. Requires admin. Read-only.`,
      inputSchema: StatusSchema.shape,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async (params: z.infer<typeof StatusSchema>) => {
      try {
        const r = await makeApiRequest<object>(BASE, "GET");
        return toolResult(render("CCN newsletter", r.data, params.response_format), r.data);
      } catch (error) {
        return fail(error);
      }
    }
  );

  server.registerTool(
    "ccn_newsletter_preview",
    {
      title: "CCN newsletter: preview an issue",
      description: `Colorado Choral Network sites only. Build the next issue for one frequency and return its subject, preview line, HTML and concerts, without sending anything. The HTML still holds Mailchimp merge tags (*|FNAME|*, *|GSLUG|*, *|UNSUB|*), which Mailchimp fills per singer. Requires admin.`,
      inputSchema: PreviewSchema.shape,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async (params: z.infer<typeof PreviewSchema>) => {
      try {
        const r = await makeApiRequest<object>(`${BASE}/preview`, "POST", undefined, { freq: params.freq });
        return toolResult(render(`Preview: ${params.freq}`, r.data, params.response_format), r.data);
      } catch (error) {
        return fail(error);
      }
    }
  );

  server.registerTool(
    "ccn_newsletter_update_settings",
    {
      title: "CCN newsletter: change settings",
      description: `Colorado Choral Network sites only. Change newsletter settings; only the fields you send change. Turning enabled on for LIVE starts emailing real singers on the schedule, so it needs confirm_production: true, which you send only when Jonathan has said so. Off Live the site refuses audiences that hold real people. Call wp_check_environment first if unsure which site you are on. Requires admin.`,
      inputSchema: SettingsSchema.shape,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async (params: SettingsInput) => {
      try {
        const body = buildNewsletterSettingsBody(params);
        if (Object.keys(body).length === 0) return toolError("Nothing to change. Send at least one setting.");
        const r = await makeApiRequest<object>(`${BASE}/settings`, "POST", undefined, body);
        return toolResult(render("CCN newsletter settings", r.data, params.response_format), r.data);
      } catch (error) {
        return fail(error);
      }
    }
  );

  server.registerTool(
    "ccn_newsletter_member",
    {
      title: "CCN newsletter: one singer's choice",
      description: `Colorado Choral Network sites only. Read one singer's newsletter choice, whether they can get it (youth-group members never do), and their Mailchimp sync state. Send freq to change their choice (instant, daily, weekly or off), for example when a singer asks by email. Requires admin.`,
      inputSchema: MemberSchema.shape,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async (params: z.infer<typeof MemberSchema>) => {
      try {
        const body: Record<string, unknown> = { email: params.email };
        if (params.freq) body.freq = params.freq;
        const r = await makeApiRequest<object>(`${BASE}/member`, "POST", undefined, body);
        return toolResult(render("CCN newsletter member", r.data, params.response_format), r.data);
      } catch (error) {
        return fail(error);
      }
    }
  );

  server.registerTool(
    "ccn_newsletter_run",
    {
      title: "CCN newsletter: sync, test or send",
      description: `Colorado Choral Network sites only. Requires admin.
  - action 'sync': copy singers and their choices into the Mailchimp audience now (no email). Off Live only the test address is synced.
  - action 'test' + freq: send that issue to the test address only (settings.test_email). The test campaign stays in Mailchimp as a [Test] draft.
  - action 'send' + freq + confirm: true: email everyone who chose that frequency, now. This emails real people. On LIVE it also needs confirm_production: true, which you send only when Jonathan has said yes to this send.
The hourly schedule sends on its own once enabled; use send only for a send Jonathan asked for.`,
      inputSchema: RunSchema.shape,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async (params: RunInput) => {
      try {
        const run = buildNewsletterRun(params);
        if ("error" in run) return toolError(run.error);
        const r = await makeApiRequest<object>(run.path, "POST", undefined, run.body, 120000);
        return toolResult(render(`CCN newsletter: ${params.action}`, r.data, params.response_format), r.data);
      } catch (error) {
        return fail(error);
      }
    }
  );
}
