### Fixed

- **An upload opens only to the people it names.** If the access of new artifacts was changed in another tab, the question before an upload still promised the old one. The server now refuses such an upload, and the web app asks once more with the new answer. If it cannot find out who will be able to open the file, it says so and waits.
- **Changing who can open new artifacts no longer undoes a change from another tab.** The setting shows the other change first and asks you to choose again.
