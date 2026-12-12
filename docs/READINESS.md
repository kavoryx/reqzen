# Agent readiness

The readiness screen scores how well an AI agent could use your APIs from their documentation alone, proposes fixes, and exports files agents can read. It is behind the `readiness` feature flag (off until you decide to ship it; developers turn it on with `REQZEN_FLAGS="readiness=on"`).

## The score

Each operation gets 0 to 100 from seven weighted checks. A check that does not apply (for example parameter docs when there are no parameters) is left out and the rest are re-weighted. A service's score is the mean of its operations; the catalog's is the mean of all operations. Scoring is offline and always gives the same answer for the same catalog.

| Check | Weight | Looks at |
| --- | --- | --- |
| Description | 25 | A summary of at least three words and a description of useful length that is not just the summary again |
| Parameter docs | 20 | Each parameter and the request body has a description and a type |
| Examples | 15 | Example, default or enum values for parameters, body and the success response |
| Error docs | 15 | 4xx, 5xx or default responses that are described |
| Safety and retry hints | 10 | Reads are safe by HTTP definition; writes need a stated effect or idempotency hint |
| Naming | 10 | An operation id, lowercase paths in one style per service, no verbs in the path |
| Auth declared | 5 | A security requirement on the operation, or declared for the service |

Grades: 85 and above is Ready, 60 and above is Needs work, below 60 is Not ready. GraphQL operations skip examples, error docs, safety, naming and auth.

## Suggestions

Suggestions cover what wording can fix: the summary, the description and parameter descriptions. The other checks need a person who knows the API, and the screen says so.

- By default a suggestion is factual wording built from what the operation already says (method, path, parameters, return type). It invents nothing.
- If you tick "Use my AI model", the model writes the wording from redacted facts. Its answer is checked: only parameters Reqzen offered, text only, bounded length. If the model fails or answers nothing usable, the factual wording is used.
- A suggestion is a proposal. It is labelled "AI-generated, not applied" (or "Suggested wording from the contract, not applied") and changes nothing until you press Accept.
- Accepting stores the text in a small overlay file (`readiness-edits.json`), not in the scan. A description the spec already has is never replaced. Undo removes the overlay, which restores the scanned text exactly.

## Exports

Built from the scan with accepted suggestions applied, and checked before they are offered. Nothing is sent anywhere.

- **llms.txt:** a title, a summary line and one item per REST operation, grouped by service.
- **Tool definitions (JSON):** one tool per operation with a JSON-Schema input and behaviour hints (read-only, destructive, idempotent) taken from the HTTP method.
- **Enriched OpenAPI:** an OpenAPI 3.0.3 file with the improved summaries and descriptions. Where a response section is missing it says "No response is documented." rather than inventing one.
