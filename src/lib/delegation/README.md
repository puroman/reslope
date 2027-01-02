# OAuth and device grants

The server supplies the clock, account queries, randomness, secret comparisons and
client metadata transport. HTTP handlers live in `application/identity`.

- The client directory checks every callback. For an HTTP loopback address, the app
  chooses its port before consent. Redemption must use that exact port.
- Consent ties the user, resource and PKCE challenge to the approved callback.
  Only the code hash goes into the database.
- A grant keeps its original deadline through every refresh. A second refresh from
  the same client within 30 seconds fails without revoking the replacement.
- A device gets a publish token only when the store consumes the approved grant.
- Extra powers (`token-scopes.ts`) are approved only when the page sends back what it showed.
  A personal token with `sign-ins` can approve too. It hands on only its own powers, confirms every request, and
  what it approves ends no later than it does. It never approves the OAuth scope `session`.
  A token with powers always has an end. `src/lib/token-powers.ts` is the only reader of them: a session does not carry
  them, so a check that does not ask there refuses a token.
