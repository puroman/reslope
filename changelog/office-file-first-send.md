### Fixed

- **The first Send takes an Office file of up to 24 MB.** Above about 18 MB it was refused, because the file travelled packed into text, which makes it a third larger. A server with this release takes the file as it is; an older server keeps the old limit.
