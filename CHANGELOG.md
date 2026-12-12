# Changelog

## Unreleased

- Plain HTTP and invalid-certificate options per environment; atomic, backed-up storage with recovery; `main.js` split into IPC registrars.
- One operation identity for REST and GraphQL; one result classifier (success, partial, failed, blocked, network error).
- Single redaction path for every model call; window guards (no new windows, confirmed external links, no permission prompts).
- Safe regular expressions and scans in a cancellable worker; validation of every IPC payload.
- Credentials moved to the operating system's secure storage; local redacted log, error catalogue and feature flags.
- Proxy support, extra certificate authorities and client certificates, with specific TLS error guidance.

## 0.3.0

- Add accessible, persistent environment drag-and-drop ordering.
- Add secure HTTP and private-network request support with exact-origin binding and sensitive transport confirmation.
- Add snapshot comparison and review-first merge workflows.
- Add global Recent APIs to Library and the collapsible sidebar.
- Harden token endpoint approval, DNS classification, archive dependencies, and snapshot merge identity handling.

## 0.2.7

- Added an editable React and TypeScript renderer with a Vite production build.
- Added a redesigned onboarding, API catalog, request review, collection, and workspace settings flow.
- Added platform-aware title-bar options, navigation shortcuts, and a keyboard-accessible command palette.
- Kept advanced legacy workflows available from the modern toolbar while their source-renderer migration is pending.
