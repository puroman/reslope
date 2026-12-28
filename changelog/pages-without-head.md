### Fixed

- **A page without a `<head>` tag looks in Reslope as it does on its own.** Browsers ignored its doctype and drew it by the rules of old pages, so sizes, distances and pictures could be off. Such an artifact can look slightly different from before, although nobody changed it. In the phone app it also keeps the light or dark theme it chose. ([details](docs/ARTIFACT-RUNTIME.md#where-a-page-runs))
