# Access

This module decides who may open an artifact, which versions they see, and what a share link
gives them. Every reader route, preview, export and fork asks it through `src/lib/share.ts` or
`src/lib/authz.ts`, which look up the facts and hand them in.

- `linkDenial` is the only place that says whom a link admits. Opening a link, returning to a
  discussion without its token and rechecking an open preview all use it.
- `decideAuthority` picks one role. A link can add to a person's own access and never reduces it.
- `viewerEdit` marks someone who may edit only because the main link admits their account. The role stays
  what it was, so nothing else follows from it.
- `decideRead` answers whether the artifact opens at all. It does not cover a version: a route that
  returns content must also check the version through `canReadVersion`.
- `decideVersions` keeps a fixed-version link on its version.

The permission rules in `permissions.ts` turn grants into actions and explain refusals. A share
can grant content editing without the management rights of a permanent editor. The membership
rules in `membership.ts` rank site grants and list which roles can be assigned.

Callers supply the facts for each decision. `bun run check:architecture` keeps request handling
and database queries outside these rules.
