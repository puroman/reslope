### Added

- **An artifact can be a website on your own domain.** Agents build it end to end through MCP, the command line or HTTP: pages, templates, blog posts and pictures, several languages, feeds, redirects, private previews, scheduling and going back to an earlier state. Each agent gets its own token with only the rights, sites and host names that you choose. Sites is off until the operator sets `RESLOPE_SITES=on`. ([details](docs/SITES.md))
- **Sites tell other programs what happened.** Signed webhooks report publications, host names, reviews and comments. Administrators can install small plugins that run in a sandbox, and a site can take its articles from the API of another CMS. ([details](docs/SITES.md#webhooks))
- **Reslope Cloud runs sites for many customers.** With `RESLOPE_CLOUD=on` each workspace has its own address, quotas and domains. Administrators can review new sites, suspend a workspace and handle reports of abuse. ([details](SELFHOST.md#sites))
