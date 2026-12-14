# Undo, second window and response comparison

**Undo and redo.** Removing an environment, a variable, a saved request or a library collection shows a notice with an Undo button. Ctrl+Z (Cmd+Z on macOS), when no text field has focus, undoes the last removal, and Shift+Ctrl/Cmd+Z redoes it. Typing inside a field keeps its normal undo. Up to 20 changes are kept for the session. An undone request comes back as a new copy of the same request, so it gets a new internal id.

**Second window.** File › New Window (Ctrl/Cmd+Shift+N) opens another window on the same workspace. Saved items (environments, variables, saved requests, the library, confirmations) are shared: a change saved in one window appears in the other within a moment. Tabs and drafts stay per window, and only the first window saves the session for crash recovery. The second window does not move where the first window opens next time.

**Comparing runs.** In a request's History, choose a saved run and Compare with current. A list of what changed appears above the two bodies: status, headers, and the body. JSON bodies are compared by path (added, removed, changed); other bodies by line. Spacing differences in JSON are ignored, and at most 500 differences are listed.
