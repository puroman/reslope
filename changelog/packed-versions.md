### Fixed

- **Old versions in S3 history stay usable when you lower `MAX_FILE_BYTES`.** Restoring, editing, downloading or copying one with a larger file was refused with 400. The limit still applies to every new file.
