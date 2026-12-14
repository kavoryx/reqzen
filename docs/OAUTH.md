# OAuth 2 sign-ins

OAuth 2 is a kind of token type (Settings > Token types > **Add OAuth sign-in**). It appears in the same Token type list as other token types, is chosen and generated from the Access token popover, and follows the same environment rules.

## Flows

| Flow | What happens |
|---|---|
| Browser sign-in (authorization code with PKCE) | Reqzen shows the provider's address and asks before opening it in your browser. After you approve, the browser returns to `http://127.0.0.1:<random port>/callback`. |
| Device code | Reqzen shows a short code and an address. You approve on any device; Reqzen checks for your approval at the interval the provider gives. |
| Client credentials | The app signs in as itself using its client ID and secret. No browser. No refresh token. |

The password grant is not offered.

## Register the redirect address

For browser sign-in, register `http://127.0.0.1/callback` as a redirect address with your provider. Loopback addresses accept any port (RFC 8252). The exact address for each attempt is shown while Reqzen waits.

## What protects the sign-in

- The listener binds to `127.0.0.1` only, on a random port, and accepts **one** callback. It closes after that, or after two minutes.
- Every attempt has its own random `state` and PKCE verifier. A callback with a missing or wrong `state` is refused and ends the sign-in, and nothing is exchanged. Requests to another path, another method or another `Host` are ignored.
- A used authorisation code cannot be used again (the provider refuses it).
- Codes, tokens and client secrets are never put in error messages or logs.
- The client secret and refresh tokens live only in the secure store, and the client secret is never sent to the window; the editor shows only that one is saved. Access tokens are kept in memory.
- A workspace or catalog export never contains a client secret, even when token values are included.
- Plain `http` to another computer, with a client secret, needs a confirmation first.

## Tokens and environments

- Each environment signs in separately. A sign-in for Staging is never used for Production.
- A token is reused until it is within one minute of expiring. Before a request is sent, an OAuth token that is about to expire is refreshed in the main process, and the Access token box and expiry are updated.
- A request never opens a browser by itself. If the refresh token no longer works, the request stops with "Your sign-in has expired. Generate a new token." and you sign in again from the Access token popover.
- Editing the provider, client or flow of a sign-in forgets its saved sign-ins. Deleting it removes them too.

## Limits

- Only Bearer tokens are supported; other token types are refused with a message.
- OAuth endpoints are reached directly; a per-environment proxy or custom certificate is not applied to them yet.
- Testing against a real provider is manual.

## Testing

Automated tests use a local authorisation server (`test/fixtures/servers/authz.js`) with fake clients and fake tokens. In a test profile, setting `REQZEN_OAUTH_TEST_BROWSER=1` replaces the browser step with a plain request that follows the redirect; this has no effect outside a test profile.
