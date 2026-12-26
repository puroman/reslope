### Fixed

- **A very large page can become small again.** A page over the request limit is stored as a folder with one file, and a pasted page or a single HTML file was refused as its next version. It is accepted now and keeps the file name, so links still open. ([details](docs/API.md))
