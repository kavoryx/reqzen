# Releasing Reqzen

> Draft only. Review required by Legal, Compliance, or relevant Omnissa control owner (licence policy, notices and consent wording).

This is the checklist for a public release (step S68). Every command runs the same on macOS and Windows (Node 22).

## Gates that stop a release

| Gate | Command | Fails when |
|---|---|---|
| Version | `npm run release:verify` | `package.json`, the lockfile and `release.config.json` disagree, or the tag is not `v<version>` |
| Licences | `npm run release:licenses` | a package has no licence, an unknown one, or one on the deny list (`build/license-policy.json`) |
| Hygiene | `npm run release:hygiene -- --require-terms` | a banned term, a secret-looking value without a fake marker, or no banned-terms list configured |

The banned-terms list is private: keep it in the CI secret `REQZEN_BANNED_TERMS` (or a file outside the repository named by `REQZEN_BANNED_TERMS_FILE`). Never commit it. A finding prints the file and line, never the term.

## Signing

- **macOS:** `npm run dist:mac-signed` signs and notarises. Needed settings (names only): `CSC_LINK` or `CSC_NAME`, and `APPLE_ID` + `APPLE_APP_SPECIFIC_PASSWORD` + `APPLE_TEAM_ID` (or the `APPLE_API_*` key set). Check them first: `node build/sign.js preflight --platform mac`. Set `REQZEN_REQUIRE_NOTARIZE=1` and `build/notarize.js` verifies with Gatekeeper after signing, so a build that was not notarised cannot be published by mistake. A notarised build must be made on macOS.
- **Windows:** `WIN_CSC_LINK` and `WIN_CSC_KEY_PASSWORD` (or `CSC_LINK` / `CSC_KEY_PASSWORD`). Check: `node build/sign.js preflight --platform win`.

Secrets come from CI variables only. They are never written to a file or printed.

## Update feed and release key

1. Create the key once, outside the repository: `node build/sign.js keygen --out ~/reqzen-keys --key-id release-2027`. Store `release-key.pem` as the CI secret `REQZEN_FEED_KEY`, then delete the file.
2. Put the printed `{ keyId, publicKey }` into `lib/update/release-keys.json`. Without a key the app refuses every update.
3. Set the CI variables `UPDATE_BASE_URL` (HTTPS address that serves the installers and the feed) and `REQZEN_FEED_KEY_ID`, and set `updates.feedUrl` in `release.config.json` to the address of `update-feed.json`.
4. The release workflow builds the feed (`make-feed`: checksums, sizes, notes from `CHANGELOG.md`, staged rollout with `--rollout N`) and signs it (`sign-feed`). Check by hand: `node build/sign.js verify-feed update-feed.json`.

Rules the app enforces (SEC-N21): the feed signature and the installer checksum are verified before anything is opened; a major version is only installed after the person confirms; a previous version can always be restored (a kept installer that still matches its checksum, otherwise the newest older release in the signed feed); updates are checked only when the person asks; stable and beta are separate channels; a staged rollout reaches a stable share of computers (a random id that never leaves the computer).

Rolling back a bad release: publish a new feed whose newest release is the good version, or set the bad release's `rolloutPercent` to 0.

## Notices and SBOM

- `node build/licenses.js notices` writes `THIRD-PARTY-NOTICES.md` (shown in Settings, About).
- `node build/sbom.js` writes a CycloneDX 1.5 SBOM, byte-for-byte the same for the same lockfile. Set `SOURCE_DATE_EPOCH` to stamp a time.
- Both files are attached to the GitHub release with `SHA256SUMS.txt`.

## Reproducible-build notes

Use the Node version in the workflow, `npm ci` (never `npm install`), and the lockfile as committed. Installer files are named from `release.config.json`. The SBOM and notices are deterministic. Signed installers differ by signature and timestamp only.

## Hosted AI consent

The wording is `lib/consent/hosted-ai.json` and carries a `version`. Change the text, raise the version, and everyone is asked again. Legal review of the wording is still required.

## Manual acceptance (after a build)

1. Install the previous version, then publish a test feed with the new one: the About page offers it, installs it, and "Go back to the previous version" returns.
2. Edit one byte of the feed: About says the feed was changed after signing and nothing opens.
3. Edit one byte of the installer on the server: About says the checksum does not match and nothing opens.
