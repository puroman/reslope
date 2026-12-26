### Breaking changes

- **The API addresses from before 0.3 are gone.** `/api/sites/…`, `/api/me/sites` and other addresses without a version answer `410` and name the new address. **Before you upgrade:** update the command line on every computer to 0.3 or later, and change your own scripts to `/api/v1/…`. ([where each address went](docs/API.md))
- **The agent tool names `reslope_get_site` and `reslope_rollback` are gone.** They are `reslope_get_artifact` and `reslope_restore_version` since 0.2. **Before you upgrade:** change prompts and scripts that call the old names.
