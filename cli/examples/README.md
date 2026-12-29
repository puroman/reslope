# One report, two versions

From the repository root, run `bun cli/examples/bikes.mjs` with Bun 1.5.
It creates a new `bike-report` directory and refuses to overwrite an existing one.
Open the two HTML files in a browser. The second adds Saturday and Sunday for a total of 1,340.

## With the browser

On a [local trial](https://github.com/puroman/reslope#install-on-one-server), upload **only** `first.html`.
Keep the same browser session and save the page address. Open the report and
add `revised.html` as a new version. Reload the original address to see the total.
Open the version history to compare the two.

## With the CLI

Use an account on a server with OIDC and comments enabled. The anonymous trial
above needs no CLI. [Build the client and sign in](../README.md#from-checkout-to-first-report),
then run these commands from the same folder where you generated the report.

```sh
reslope whoami
reslope publish bike-report/first.html --title "Bike traffic" --visibility private --json
```

Check the returned access before sharing. Use the returned slug in place of
`SLUG` below. Give a teammate [the commenter role](../README.md#people-and-their-roles) on this report and ask them to request
a weekend total, or add that comment yourself.

```sh
reslope comments add SLUG "Can you add the weekend total?"
reslope comments handoff SLUG
reslope info SLUG --json
```

For a real handoff, connect [another MCP client](https://github.com/puroman/reslope/blob/main/docs/MCP.md#continue-in-another-ai)
to your account. Give it the report link and ask it to read the open comments,
check the current file and add the weekend total as a new version at the same link.

To do that step yourself instead, use the version ID of the original report for
`BASELINE`. If someone already changed the file, review their work before retrying.

```sh
reslope update SLUG bike-report/revised.html --expected-version BASELINE
reslope info SLUG --json
```

The version ID should change and the slug should stay the same.
