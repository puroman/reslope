### Fixed

- **A published version no longer gets a file afterwards.** If a tool finished an upload in parts while one of its files was still on its way to storage, the file landed in the version that was already published, and the size limit did not count it. Such an upload now stays open and names the file it waits for.
