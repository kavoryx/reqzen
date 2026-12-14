# Help

Press F1 (Windows, Linux) or Cmd+/ (macOS), or choose Help › Reqzen Help. The panel searches three things at once, fully offline: the guides in `docs/help`, the explanation of every error code, and every setting. Choosing an error shows why it happens and what to do, and links to the guide. Choosing a setting offers "Open this setting".

- **Why? links.** Error notices have a Why? button that searches help for the message. A failed request that was stopped by a safety check or by the network has "Why is this happening?" next to Copy response, which opens that error's explanation directly.
- **Sample tour.** "Replay the sample tour" resets the tour and opens the sample workspace.
- **For contributors.** Every `E_` code used in `lib/` must have an entry in `lib/errors/catalog.js` pointing at an existing guide; `test/help` fails otherwise. Add or change a guide by editing `docs/help/<topic>.md` (first line is the title). Guides ship in the app (`release.config.json`).
- **Not included yet:** answering "how do I…" in chat from help text (read-only). The panel does not call any model.
