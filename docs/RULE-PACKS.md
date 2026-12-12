# Rule packs

A rule pack teaches Reqzen's scanner a new framework without changing the app. A pack is **data only**: it never contains code and nothing in it is ever run. It is behind the `rulepacks` feature flag (off until you decide to ship it; developers turn it on with `REQZEN_FLAGS="rulepacks=on"`). With the flag on, Settings has a **Rule packs** page.

## The format

One JSON file:

```json
{
  "manifest": { "id": "micronaut-java", "version": "1.0.0", "name": "Micronaut (Java)", "author": "Example Author", "frameworks": ["Micronaut"], "signature": { "algorithm": "ed25519", "publicKey": "...", "value": "..." } },
  "rules": [ { "name": "Micronaut (Java)", "fileExtensions": [".java"], "classMarkers": ["Controller"], "mappings": [ { "annotation": "Get", "method": "GET" } ], "...": "a normal Reqzen scan rule set" } ],
  "tests": [ { "fixture": "orders", "expectedOperations": [ { "method": "GET", "path": "/orders" } ] } ],
  "fixtures": { "orders": { "service": "orders", "files": { "src/main/java/acme/OrdersController.java": "...source text..." } } }
}
```

- `rules` holds 1 to 10 scan rule sets in the same format as Settings › Scan rules (HTTP, or `"kind": "graphql"`).
- `tests` name a fixture and the operations the rules must find in it (`ruleSet` picks which rule set; default is the first). A pack with no tests installs but shows a warning, because it cannot show that it works.
- `fixtures` are small source folders written as text. They are inert: they are only read by the scanner.
- A working example is in `lib/rulePacks/examples/micronaut-java.json`.

## What is checked

Before anything is installed, every pack goes through static validation. All problems are listed at once.

- Only plain JSON: no functions, no `__proto__`, `constructor` or `prototype` keys, nesting up to 12 levels, a 512 KB size limit.
- Every rule set goes through the same validator as a hand-written one. Every regular expression (skip patterns, version pattern, and any other field named like a pattern) is checked for catastrophic backtracking, back-references, bad syntax and length. The scan itself also runs in a worker with a time budget.
- Fixture paths must be relative and safe: no `..`, no leading `/`, no backslashes or drive letters, at most 8 folders deep. At most 20 fixtures, 50 files each, 64 KB per file, 256 KB in total.
- Tests must name a fixture and rule set that exist, with standard methods and paths that start with `/`.

## Signatures and provenance

A pack can be signed with Ed25519. The signature covers the manifest (without the signature), rules, tests and fixtures, so changing even one character breaks it.

| Shown as | Meaning |
| --- | --- |
| Verified | The signature is valid and you have trusted the signing key |
| Signed, key not trusted | Nobody changed it since it was signed, but Reqzen cannot tell who owns the key |
| Unsigned | Nobody vouches for who wrote it |
| Changed or damaged | It does not match its signature, or the installed file changed. It is refused or not used |

Installing always needs your confirmation (pressing Install). An unsigned pack, or one signed with a key you have not trusted, also needs you to tick **I trust this author**. A pack that fails its signature can never be installed. You can trust a key by its fingerprint (shown with the pack).

Packs are checked again every time they are read: a pack file edited on disk after install is marked unusable and is not offered as a preset. Reqzen ships with no trusted keys yet; first-party packs get theirs at release time.

To sign your own pack: `node scripts/sign-rule-pack.js keygen mykey`, then `node scripts/sign-rule-pack.js sign mypack.json mykey`. Keep the `.private.pem` file secret.

## Trying a pack

- **Run its tests** scans each fixture with the pack's rules and compares the result with what the test expects, showing what was missing or unexpected.
- **Test on a folder** scans a folder you choose and reports how many operations the pack finds and a sample. Nothing is saved and nothing is written to that folder.
- **Load into scan rules** puts the pack's rule set in the scan-rules editor, exactly like a built-in preset. You still press Save to use it.

## Uninstalling

Uninstall removes the pack file, its entry, and every backup copy of the pack the storage layer made. The small index of installed packs keeps no pack rules. Presets from the pack disappear at once.

## The registry (optional)

A registry is a static JSON file at an address you type, shaped like `{ "v": 1, "packs": [ { "id", "version", "name", "author", "description", "url", "sha256" } ] }`. Reqzen contacts it only when you press **Open registry**, only over https (or plain http to this computer), without following redirects, and with size and time limits. Each entry pins the SHA-256 of the pack file: a download that does not match is refused, so a changed file at the same address cannot slip in. Reviewing a registry pack is the same review as for a file; nothing is installed until you press Install.
