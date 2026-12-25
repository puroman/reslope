# Entries for the next release

One file for each change that people will notice, so that two PRs never edit the same lines.
Name it after the change, such as `folder-search.md`. The first line is the section, and the
rest is the entry as it will stand in the changelog:

```md
### Added

- **The library searches inside folders.** Type a word to see matches from every folder. ([details](docs/API.md))
```

- **Sections:** Breaking changes, Faster and smaller, Added, Changed, Removed, Fixed, Upgrade steps.
- **Links** start at the top folder of the repository, because the entry moves to `CHANGELOG.md`.
- **Two sections** need two files.

The release joins the files into `CHANGELOG.md` and deletes them.
