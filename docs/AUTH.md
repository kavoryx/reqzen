# Request authentication (S66)

Besides the access-token box and OAuth 2 (see `OAUTH.md`), a request can be authenticated four more ways. Choose one under **Authentication type** in the request builder.

| Type | What Reqzen adds to the request |
| --- | --- |
| Basic | `Authorization: Basic base64(user:password)` (UTF-8) |
| Digest | Sends once; if the server answers `401` with a Digest challenge, sends again with the computed `Authorization`. MD5 and SHA-256, `qop=auth` or none. |
| API key | A key in a header, in the address (query), or in a cookie. |
| AWS Signature V4 | `X-Amz-Date`, `Authorization` and, if given, `X-Amz-Security-Token`. `X-Amz-Content-Sha256` is added for service `s3`. |

## How it works

- Credentials are applied to the **final** request, after variables and dynamic values are filled in, and again on every retry (a signature is never reused).
- Signers return headers only. They never open a connection.
- Values are kept in memory for the session. They are not saved with the request, the history, a flow or an export.
- Every secret value is registered for masking: it is replaced by `••••` in the response body, response headers, the large-response tail, history and the cURL preview (which shows placeholders only).
- A request using one of these types does not also send the access-token box.
- Plain `http` addresses ask for confirmation before a credential is sent, as for the access token.

## Limits

- Digest: `MD5-sess` and `auth-int` only are not supported and say so.
- AWS: query and path rules follow the published test suite (non-S3 paths are encoded once more, S3 paths once). Unsigned payload and chunked uploads are not supported.
- Header names `Host`, `Content-Length`, `Connection`, `Transfer-Encoding`, `Cookie` and `Proxy-Authorization` cannot be used for an API key.
