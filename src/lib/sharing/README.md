# Sharing

These are the rules for creating, changing and ending access. `src/lib/access` decides who may
open an artifact; this module decides what a manager may set up.

- `links.ts`: share links and the people invited to them. A revoked link never comes back.
  Changing who a link admits, or what they may do, raises `access_revision`, which ends
  remembered discussion access.
- `passcodes.ts`: codes, the stored main-link code and the signed proof a visitor keeps after
  entering one. A new code ends every proof of the old one.
- `main.ts`: who may open the main link, and whether it is set by hand or follows a shared folder,
  the shared collection or a default. All changes go through one write, so the stored audience,
  `sites.visibility` and the comment setting agree. A link that follows closes when its folder does.
- `scopes.ts`: shared folders and the shared collection, and filing artifacts in them. A change is
  previewed first and applies only while the preview still holds. A follower that a change cannot
  reach is closed until the folder is saved again or a manager changes the artifact.
- `bulk.ts`: one change to several artifacts, all or nothing, with the same preview.
- `listing.ts`: SQL that tells lists how an artifact is shared.
- `official.ts`: the one official version. Publishing and the official-version routes both use it.

Callers check the permission first and pass in a database query that runs in their transaction.
`npm run check:architecture` keeps requests, sessions and settings out of this directory.
