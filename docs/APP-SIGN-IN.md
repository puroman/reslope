# Sign in to an app through the browser

This page is for authors of a Reslope app for computers or phones. Identity providers such as Google refuse to sign people in inside an app's own window, so the person signs in with their usual browser, or on a phone in the system's browser sheet, and the app then opens a session.

To connect an agent or another tool, use [MCP](MCP.md) instead. Only the built-in client `reslope-app` can open a session.

The apps in this repository use [`@reslope/connections/sign-in`](../packages/connections/README.md#sign-in-open-a-session-and-sign-out), which follows this page. Read on to change it or to write an app of your own.

## Three steps

### 1. Ask in the browser

This is the way on a computer. For a phone, also read [On a phone](#on-a-phone). Listen on a free port of `127.0.0.1` or `[::1]`. Make a random `state` and a PKCE verifier, and keep both in memory. Open this address in the person's browser:

```text
https://your-server/oauth/authorize
  ?client_id=reslope-app
  &redirect_uri=http://127.0.0.1:PORT/signed-in
  &response_type=code
  &resource=https://your-server/api
  &scope=openid email artifacts:read artifacts:write session
  &state=RANDOM
  &code_challenge=SHA256_OF_VERIFIER_IN_BASE64URL
  &code_challenge_method=S256
```

Encode the values. If the server runs under a path, put it before `/oauth` and `/api`. The person signs in and approves the app. The page appears every time, even if they approved the app before.

To add a second account, open `/api/auth/login?switch_account=1&return_to=…` with the encoded path and query above. The person then chooses an account. This also changes the account they use in that browser.

### 2. Exchange the code

The browser returns to your listener with `code`, `state` and `iss`. Ignore the request unless `state` is yours and `iss` is the server's address. Then close the listener and send the code within 60 seconds:

```sh
curl https://your-server/oauth/token \
  -d grant_type=authorization_code -d client_id=reslope-app \
  -d redirect_uri=http://127.0.0.1:PORT/signed-in \
  -d code=CODE -d code_verifier=VERIFIER
```

You get an access token for one hour and a refresh token. To learn whose account it is, call `/oauth/userinfo` with the access token. If you expected another account, send the new refresh token to `/oauth/revoke` as in [Sign-out](#keep-it-working) and stop. Otherwise that account keeps an open connection that nobody uses.

### 3. Open the session

Send the access token from the network stack of the window, so that the cookie lands in its store. In Electron, use the `fetch` of that account's session partition:

```js
const partition = session.fromPartition("persist:" + connectionId);
await partition.fetch(server + "/api/v1/auth/app-session", {
  method: "POST", credentials: "include", redirect: "error",
  headers: { authorization: "Bearer " + accessToken },
});
```

The answer sets the usual session cookie. Now load the web app in a window with the same partition. The app never has to read the cookie.

| Answer | What to do |
| --- | --- |
| `200` | Load the window. The body has `account.id` and `expiresAt`. |
| `401` | Refresh the token and try once more. If that fails, start again with step 1. |
| `403` | The connection was approved without `session`. Start again with step 1. |
| `429` | Wait as many seconds as `Retry-After` says, then repeat the call. |

## On a phone

The steps are the same, with these differences:

- **Return address.** Use exactly `dev.reslope.app:/signed-in`, with one slash, in steps 1 and 2. Nothing listens on a port. Register the scheme `dev.reslope.app` for the app. The answer arrives as `dev.reslope.app:/signed-in?code=…&state=…&iss=…`. Check `state` and `iss` as in step 2.
- **Browser.** Open the request in the system's browser sheet: `ASWebAuthenticationSession` on iOS, a Custom Tab on Android. Never use an embedded web view. The app could read the password there, and identity providers refuse it.
- **Second account.** Open the `switch_account=1` address from step 1 in the same sheet. Otherwise the sheet may go on with the account that is already signed in. The person can still pick the same account again, so compare the account as in step 2.
- **Another app can claim the scheme,** because phones do not reserve it for one app. If it catches the answer, it gets a code that is useless without the verifier, which your app sends only to the server. If it starts its own request, the person still sees the approval page, which appears every time and gives a warning.

## Keep it working

- **Refresh the tokens** at least every 30 days, even if the window is in use. Without a valid refresh token the session ends too. Everything ends 90 days after the approval.
- **If the answer to a refresh gets lost,** send the same refresh token again. You get new tokens, as long as nobody has used the lost ones, for about 7 days. The lost ones stop working. Servers up to 0.3.9 refuse the repeat, and after 30 seconds it ends the connection.
- **Leave out `scope` when you refresh.** A refresh without `session` ends the session. A refresh that asks for more than was approved is refused and ends the connection.
- **One session per connection.** Opening a new one ends the previous one. Give each account its own connection and partition.
- **Name the account in every request.** Send `Reslope-Account: <account id>` with what the window asks from `/api/v1`. If the session has ended or belongs to someone else, the server answers `401` with `code: "session_ended"` before a write begins. Open a new session with step 3, then repeat the request. Check for the feature `expected-account` first. ([details](API.md#say-which-account-a-request-is-for))
- **Sign-out.** Signing out in the window ends its session but not the connection. Send the refresh token to `/oauth/revoke` as well. After 0.3.9 that also works with one you used already, if the answer got lost.
- **Sign-in pages in the window.** A signed-out web app goes to `/api/auth/login` by itself. Catch that address and start with step 1.

## Security

- **A stolen code** is useless without the verifier. It works once and for 60 seconds. If anyone uses it again, at any time, the connection and its session end.
- **A stolen access token** gives full use of the account until it expires, at most one hour. A session opened with it can last until the connection ends, but it also signs the real window out.
- **A stolen refresh token** is worth the account until the connection ends, at most 90 days after the approval. Keep it in the system's keychain. Each refresh leaves only one of the thief and the app with working tokens. The other one's next refresh ends the connection, if it comes more than 30 seconds later. The exception is a refresh token whose new tokens nobody has used yet: it still works. So use new tokens once right away, for example with `/oauth/userinfo`.
- **To stop a thief,** the person chooses **Settings → Apps and tokens → Revoke**. The session ends with the next request. A session never outlasts its entry in that list, which shows it as **Full access**. They should also revoke personal tokens they don't recognise: a session can create them, and they outlive it.
- **When an administrator disables the account,** its sessions, connections, personal tokens and approvals that were not used yet all end at once. Enabling the account again brings none of them back: the person signs in anew.
- **The list tells devices apart** by the address the app returned to: "Reslope app (computer)" or "Reslope app (phone)". Two phones have the same name, so look at the dates. Another program can use the same address, so the name proves nothing.
- **Web pages cannot use this address.** It ignores cookies and refuses every request with an `Origin` header.
- **What it does not solve:** another program on the same device can pretend to be the Reslope app, because an installed app cannot prove what it is. The approval page therefore appears every time. Approve only a sign-in you started yourself.

## For operators

- The proxy needs no new rule if it already forwards `/api/*` and `/oauth/*`. It must keep the `Authorization` and `Set-Cookie` headers.
- The app works with `RESLOPE_OAUTH_DCR=off` and is not limited by `RESLOPE_OAUTH_CLIENT_HOSTS`.
- **Before going back to 0.3.0,** end the sessions that apps opened. Release 0.3.0 does not know that they belong to a connection, so **Disconnect** would no longer end them, and they could last until 90 days after the approval:

  ```sql
  UPDATE sessions SET revoked_at = (extract(epoch FROM now()) * 1000)::bigint
  WHERE grant_id IS NOT NULL AND revoked_at IS NULL;
  ```
