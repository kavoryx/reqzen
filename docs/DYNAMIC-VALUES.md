# Dynamic values and captures

Type these in the address, a header or a body. They are filled in when you send, in the main process.

| Value | Gives |
| --- | --- |
| `{{$timestamp}}` | Seconds since 1970 |
| `{{$isoDate}}` | The date and time, for example 2026-12-12T10:30:00.000Z |
| `{{$uuid}}` | A random identifier |
| `{{$randomInt(1,10)}}` | A whole number from 1 to 10 |
| `{{$randomString(8)}}` | 8 random letters and digits (1 to 256) |
| `{{$env.NAME}}` | The environment variable NAME. Names that look like secrets (key, token, password, secret and so on) are refused |
| `{{$capture.NAME}}` | A value captured from an earlier response |

An unknown or badly written name stops the send with a message. It is never replaced by an empty string.
Set `REQZEN_SEED` to a number to make random values repeat exactly, which is useful in tests.
Use **Show resolved values** in the request's Captures panel to see what will be sent. Random values are drawn again when you send unless a seed is set.

## Capture rules

A rule takes a value from a response: a path into the JSON body (`data.items[0].id`), a header (with an optional pattern), the status code, or a pattern over the body.
It is kept for this session, this environment, or this collection.

- A captured value remembers the environment it came from. Using it in another environment is refused.
- Mark a rule as secret, or name it like a credential, and the value is kept encrypted and shown as dots. It is masked in the response that held it.
- In the address, a value is encoded, so a slash or a space in it cannot change the path.
- The saved request keeps the template text, not the value.
