### Fixed

- **An edit no longer drops files.** An upload in parts could give an artifact that is a single page more files, and the next edit then kept only the page. Such an upload is refused now, as in one request. An artifact that already has more files keeps them when you edit it.
