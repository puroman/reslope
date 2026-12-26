### Fixed

- **An open artifact with shared data can write on after the session was renewed.** Before, the first write after the same person had signed in again was refused, and an artifact that shows no errors lost it without a word. A write for another person is still refused. ([#516](https://github.com/puroman/reslope/issues/516))
