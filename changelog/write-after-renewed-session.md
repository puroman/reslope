### Fixed

- **The first write of an open artifact after its reader signed in again is no longer refused.** An artifact with shared data that shows no errors lost that write without a word. A write for another person is still refused. ([#516](https://github.com/puroman/reslope/issues/516))
