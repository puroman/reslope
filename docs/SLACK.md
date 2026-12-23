# Slack link previews

Link previewers fetch without signing in, so a team-only artifact link pasted anywhere shows the
generic Reslope card. A Slack app installed in your workspace fixes that for Slack: Slack
sends it every artifact link posted in the workspace (public and private channels, DMs; no invite
needed), and the server answers with the artifact's title, description and feed preview.

What gets a preview: unlisted and public artifacts, and team or signed-in artifacts of the
organization the workspace belongs to (`RESLOPE_SLACK_TENANT_ID`, default the shared `init` workspace).
Private, invited-only and passcode artifacts, and anything in a disabled organization, never do. The image URL is signed but does not expire: Slack fetches it again whenever its own copy is evicted, and access is re-checked on every request. It serves the artifact's current preview, or the brand card while none is ready.

Limitation: in a Slack Connect channel, guests from the other company see the preview a member
posts. Links they post themselves are not sent to the app.

The data freshness line appears only when the main link works anonymously and data readable
by that audience changed after the content version. Slack renders the timestamp for each
recipient. Data-backed feed images use the brand card in Slack.

## Setup

1. Open [Your Apps](https://api.slack.com/apps) and paste this YAML into your existing app's
   **App Manifest** editor, or use it to create a new app. Keep your current Reslope host and
   Events API request URL when adapting the example.
   ```yaml
   display_information:
     name: Reslope
     description: Previews Reslope links and suggests publishing shared artifacts
   features:
     bot_user:
       display_name: Reslope
       always_online: false
     unfurl_domains:
       - artifacts.example.com
       - claude.ai
       - chatgpt.site
       - pages.grok.bot
   oauth_config:
     scopes:
       bot:
         - links:read
         - links:write
         - chat:write
   settings:
     event_subscriptions:
       request_url: https://artifacts.example.com/api/slack/events
       bot_events:
         - link_shared
     org_deploy_enabled: false
     socket_mode_enabled: false
     token_rotation_enabled: false
   ```
   Slack checks the request URL, so set step 2 and deploy first; until then, create the app
   without `unfurl_domains` and `event_subscriptions` and add them afterwards.
2. Set `RESLOPE_SLACK_BOT_TOKEN` (Bot User OAuth Token, `xoxb-…`) and `RESLOPE_SLACK_SIGNING_SECRET` (Basic
   Information → App Credentials) on the API service. With either unset, `/api/slack/*` returns 404.
   On a multi-organization server, set `RESLOPE_SLACK_TENANT_ID` to the organization the workspace belongs to.
3. In **OAuth & Permissions**, install or reinstall the app to the workspace to grant the scopes.
   Invite the bot to the channels where you want reminders.

## Automatic reminders for external artifacts

Reminders are off by default. To enable them set `RESLOPE_SLACK_REMINDERS=on`.

When someone posts a supported external link, the bot can ask them to publish a copy in
Reslope and share the new link in the thread. The reply links to `/for-agents` on the
Reslope deployment's `RESLOPE_PUBLIC_URL`.
The bot sends one reminder per posted message, in the original thread if there is one.

The bot replies to these HTTPS links:

- Claude Artifact pages at `claude.ai/artifact/<id>`, `claude.ai/public/artifacts/<id>`,
  or `claude.ai/code/artifact/<id>`.
- ChatGPT Sites, including sites published from Codex, on a subdomain of `chatgpt.site`.
- Grok Bot Pages at `pages.grok.bot/<page-slug>`.

The bot skips service homepages, Claude chats, and Codex task links. For a previews-only setup,
register only your Reslope host and omit `chat:write`.
The same `link_shared` delivery limits apply, including the Slack Connect limitation above.
