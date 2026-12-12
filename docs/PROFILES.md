# Profiles

Step S74. A profile is a separate data folder, so nothing can leak between profiles by construction.

## How it works

- The list of profiles is `profiles.json` in the data folder (`<app data>/API Explorer`). It is the only file outside a profile.
- The first profile, **Personal** (id `default`), uses the data folder itself, so nothing is moved on upgrade.
- Every other profile (id `p-` and 8 hex digits) uses `<data folder>/profiles/<id>`.
- At start-up `main.js` reads the list and points Electron's `userData` at the profile in use **before any store opens**. Every setting file, history, cookie jar, secret store, log, cache and the browser storage is derived from that folder. A test (`test/profiles/store.test.js`) fails if any code under `lib/` reads another operating-system folder.
- Large responses wait in the system temp folder; each profile has its own temp folder (`reqzen-responses-<uid>-<id>`).
- Secrets: `secrets.json` is per profile; the operating system key that protects it is shared, as it is for any app.

## Switching

`profile:switch` writes the new active profile and restarts the app (`app.relaunch()`), because every store is opened once at start. It is not instant, and this is on purpose: reopening each store in place would risk mixing data. Before the call the page saves the open tabs (the same save as when a window closes).

A switch is **refused** with `E_PROFILE_BUSY` while a request, an open stream or a scan is running (`lib/profiles/activity.js`). Other work, such as an AI answer being written, is not counted; a restart cuts it off.

Tests set `REQZEN_NO_RELAUNCH=1` (never in a packaged app) so a switch only writes the choice and the test starts the next run itself.

## Sensitive profiles

A profile marked sensitive is held to the local model (SEC-N26):

- `docProviderFor` in `lib/ipc/ai.js` is the one place that picks the AI provider; for a sensitive profile it answers `local` whatever was saved, so every AI feature follows it.
- Saving a hosted provider, saving a hosted API key, listing models and probing a model all return `E_PROFILE_SENSITIVE`.
- `claude` and `openai` (OpenAI-compatible) are both treated as hosted, even if an OpenAI-compatible server runs on this computer. Use Ollama for a sensitive profile.
- The mark applies immediately to the profile in use; no restart is needed.

## Limits and rules

Up to 8 profiles. Names are 1 to 40 characters and unique ignoring case. The first profile and the one in use cannot be removed. Removing deletes only `<data folder>/profiles/<id>`.

## Where it is in the app

- Title bar: the profile in use, shown once there is more than one profile.
- Settings › Data › Profiles: add, rename, mark sensitive, switch, remove.
- Settings › AI: the provider list is locked with a note when the profile is sensitive.
