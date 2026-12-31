# Reslope

Reslope is an open workspace where people and AI agents build on the same work. Publish a page, report, document or small tool from any AI client. Share it at one link, and let a teammate or another agent continue it.

Run it yourself for one person, a family, a team or a company. You don’t need a Reslope account or a particular AI vendor.

[Try the example](#try-a-report-offline) · [Install](#install-on-one-server) · [CLI](cli/README.md) · [Connect an agent](docs/MCP.md) · [Contribute](CONTRIBUTING.md) · [Changelog](CHANGELOG.md) · [Open-source credits](OPEN_SOURCE.md)

## Try a report offline

Open [the sample report](website/public/traffic.html) from a checkout, or generate two
HTML files with [Bun](https://bun.com/docs/installation) 1.5 at the repository root.

```sh
bun cli/examples/bikes.mjs
```

Open `bike-report/first.html`. A reviewer wants the weekend total. In
`bike-report/revised.html` you should see **1,340 crossings** from Saturday and Sunday.
The script creates a new folder without uploading anything. Follow the
[browser, CLI and agent walkthrough](cli/examples/README.md) to publish the first
file privately and revise it at the same address.

## What we stand for

- **Your work outlives the tool that made it.** Every version keeps its link, files and discussion. You can switch AI products and download your files at any time.
- **Any agent can take part.** Clients connect through [MCP](docs/MCP.md), HTTP or the [CLI](cli/README.md). Reslope doesn’t include or require a model.
- **Agents get a documented path.** They can find earlier work, read feedback, publish a revision and recover from a conflict without someone clicking through a browser.
- **You decide who gets in.** Share with a person, a team or anyone with the link. Disconnect any AI client in Settings.
- **The product stays open.** Self-hosting, file export and the agent interfaces belong to this MIT-licensed project.

## What you can do

Imagine an agent prepares a weekly sales report. It publishes the HTML privately. You share it with the team, discuss a chart in the reader and ask the agent to revise it. The next version keeps the same link. You can still open last week’s report or mark a reviewed version as official.

| Task | Features |
| --- | --- |
| Publish | Upload an HTML file, a site directory or ZIP, or share a PDF, Word document or slide deck. Set `RESLOPE_WITH_GOTENBERG=on` for Office previews. |
| Find work | Search titles and extracted text, filter by tag and organize artifacts in folders. |
| Review | Leave [comments](docs/COMMENTS.md), mention teammates and retrieve feedback from an agent. |
| Manage revisions | Open and restore earlier versions, or mark an [official version](docs/OFFICIAL-VERSIONS.md). |
| Continue in another AI | [Connect a second client](docs/MCP.md#continue-in-another-ai) to the same account. It finds the work, its feedback and its history without the old conversation. |
| Control access | Set [roles and permissions](docs/RBAC.md), share a particular version and revoke individual links. |
| Build interactive tools | Save form responses in [Artifact Data](docs/ARTIFACT-DATA.md) and refresh dashboards with [scheduled connectors](docs/LIVE-ARTIFACTS.md). |

## Where it’s going

Today Reslope holds published work, its versions, its discussion and small tools with saved data. We want it to become the memory you share with your agents, with notes, decisions and projects kept beside the tools that use them.

That part isn’t built yet. The [desktop app](apps/desktop/README.md) runs on macOS and Linux. The [phone app](docs/PHONE.md) is in development, and an optional managed service may follow. You can still self-host Reslope and use it entirely in a browser.

We build one working step at a time, and the order can change as people use it.

## Install on one server

Use Linux with Git, Make, Bun 1.5, Docker 24+ and Docker Compose 2.24+. Start in a new directory with a fresh database. For an existing installation, see the [server guide](SELFHOST.md). The default stack includes PostgreSQL, the web app, the API and a Caddy gateway.

```sh
git clone https://github.com/puroman/reslope.git &&
cd reslope &&
install -m 600 .env.example .env &&
make doctor && make build && make up
```

Open [Reslope on port 4300](http://127.0.0.1:4300) on the host.
Upload [the sample report](website/public/traffic.html) in the browser.
Edit the file locally, then add it as a new version of that report.
Reload the original link to check that your edit appears. Use `make ps` to check the services and `make down` to stop them.

**Keep the trial on loopback.** The example allows anonymous uploads. New artifacts start private. Before exposing the service, set `RESLOPE_PUBLIC_URL`, configure HTTPS and choose who can publish.

| Deployment | Guide |
| --- | --- |
| One host with local files and backups | [Single-server setup](SELFHOST.md) |
| Multiple replicas with OIDC, PostgreSQL and S3-compatible storage | [Production setup](DEPLOY.md) |
| Development with disposable data and test accounts | [Developer setup](CONTRIBUTING.md) |

## Fast on a small server

Reslope 0.2.0 runs on [Bun](https://bun.com) instead of Node.js. On the same machine and data:

| | Node.js 24 | Bun 1.5 |
| --- | --- | --- |
| Artifact details, requests per second | 1,553 | **2,930** |
| Public list page, requests per second | 480 | **1,151** |
| API memory after load | 428 MB | **77 MB** |
| Web memory after load | 249 MB | **75 MB** |

See [the benchmarks](docs/BENCHMARKS.md) for the method, the test results and what got larger, and [the changelog](CHANGELOG.md) for everything else in 0.2.0.

## Connect a terminal or agent

- **CLI** · [Install the command](cli/README.md#from-checkout-to-first-report), sign in to an OIDC-enabled server with `reslope login --base https://your-host.example`, then publish the [example report](cli/examples/README.md).
- **Without a browser** · An agent can run a whole server from the command line. [This guide](docs/CLI-ADMIN.md) goes from an empty server to daily work.
- **MCP** · Connect a client to `https://your-host.example/mcp` or run `reslope mcp` over stdio. See [authentication and examples](docs/MCP.md).
- **HTTP** · Open `/for-agents.md` on your server for its publishing instructions, access policy and API examples. The [address list](docs/API.md) says which addresses stay stable.

## Customize your instance

Set the display name with `RESLOPE_INSTANCE_DISPLAY_NAME`. Use `RESLOPE_DEFAULT_VISIBILITY` for new uploads and `RESLOPE_AGENT_POLICY` for deployment-specific agent instructions. [Slack](docs/SLACK.md) reminders and analytics are optional. See [all settings](.env.example).

To change the mark and colors, edit [identity.json](packages/contracts/src/identity.json). With Inter and the development dependencies installed, run `bun scripts/brand-assets.mjs && bun scripts/design/tokens.mjs` and rebuild both images. The iPhone and Mac apps have a layered glass icon of their own, which Icon Composer edits. See [its files](apps/mobile/assets/README.md).

## Contribute

People and coding agents are both welcome. Start with the [contributor guide](CONTRIBUTING.md). Agents should also read [AGENTS.md](AGENTS.md). Automated checks enforce the module boundaries, so a change that crosses one fails before review.

## Open source

Reslope is available under the [MIT License](LICENSE). We thank the maintainers of artifact-site, React, Hono, PostgreSQL, PDF.js, Caddy, Gotenberg and the other [projects Reslope uses](OPEN_SOURCE.md). See [NOTICE](NOTICE) for attribution and [SECURITY.md](SECURITY.md) for private reporting.
