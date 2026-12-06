# UI architecture

The desktop renderer is authored in `ui/src/` with React and TypeScript. Vite builds the production renderer into `app/`, the directory loaded by Electron and included by the installers. The packaged app does not fetch remote scripts, fonts, icons, or other assets.

## Shared design system

`ui/src/styles.css` defines the shared light/dark palette, five accent colours, semantic status colours, typography, spacing, focus rings, radii, and elevation as CSS custom properties. The renderer uses system fonts and bundled CSS only. Controls and cards use compact spacing in the workspace; onboarding and dialogs have more generous spacing.

Semantic buttons, labelled inputs, visible keyboard focus, reduced-motion handling, and forced-colour focus treatment are shared across the views. HTTP method badges always retain their method text as well as a colour cue.

## Platform layer

The preload exposes the runtime platform as `window.desktop.platform` (`mac`, `win`, or `linux`). The renderer uses it for shortcut labels and platform-specific radii. Electron uses an inset title bar and native Settings menu item on macOS; Windows uses an overlay title bar, a hidden-until-Alt menu, and a Mica-capable window background. Interactive controls opt out of the draggable title-bar region.

The app remains a single renderer and keeps the existing `window.desktop` IPC bridge for file dialogs, scanning, settings, and checked API requests. The renderer does not send network requests directly. Request execution and destination checks remain in the Electron main process.

Completed API runs are recorded at the same IPC boundary in a versioned local request-history store. The store masks recognized credentials, but other private data can remain and local files are not encrypted. The renderer receives compact list rows and loads a full response only when a history item is selected. History can be limited to the current session, retained locally with bounded age and unpinned count limits, or cleared from **Settings → Privacy and data**. Pinned entries are exempt from automatic age and count removal.

Electron loads the source-built renderer from `app/renderer/`.

## Navigation and shortcuts

The workspace provides Home, Catalog, Collections, and Settings navigation with the active section clearly marked. Home is available from the brand button and sidebar, including when a saved catalog is active. API search is available from the toolbar; the command palette finds views, operations, settings, and environments.

Status messages appear as semantic, colour-coded balloons at the top right and dismiss automatically; errors remain visible longer and any balloon pauses dismissal while focused or hovered. Documentation generation exposes Stop controls, and stopping aborts the active provider request while preserving completed chunks.

The API Catalog paginates filtered operations with selectable page sizes while keeping search and service filters deterministic. External documentation prompts copy the active source scan rules with the prompt, so another tool applies the same API-identification rules. Source scans derive operation summaries and descriptions from controller doc comments, Python docstrings, handler names, and route facts before optional AI enrichment; they do not require a model call to produce basic documentation.

Catalog columns expose pointer and keyboard resizers, while saved preferences retain the five core widths. Natural-language search and request-document parsing remain local-first: the **Open best match** workflow does not call a model, and **Apply document** only asks the configured planner when that feature is enabled. AI workflow policy is centralized in `lib/aiFeatures.js`, so new AI surfaces can add feature controls without changing the basic catalog or request workflow. Request planning never sends a request; users still review populated fields before sending.

The request builder keeps the active draft separate from history selection. By default, opening an API or a Recent APIs item restores the latest request draft and the response exactly as it was displayed after active-token removal. The request draft remains redacted. This can be disabled in **Settings → Privacy and data**; access tokens and selected local files are not persisted as reusable request credentials or handles. A manually selected history item remains read-only and never mutates the active request until the user selects a response property, previews its destination, and confirms **Insert value**. In the destination request, the history panel can browse the current request, workspace, pinned items, or all workspaces, with search and pagination.

Users may instead save a selected scalar as an environment-specific variable and explicitly opt in to an automatic JSON-property mapping. Following a successful source response, the main process extracts a non-sensitive property and updates the variable; it does not send dependent requests. Missing or redacted values mark the mapping unavailable and block substitutions until a subsequent successful update. Mappings can be removed in Variables settings. Current responses are kept in memory per request during the session and, when remember-last-execution is enabled, the latest response is restored from history.

The reuse list shows at most 500 properties (and inspects at most 10,000 JSON nodes) to limit renderer work. It indicates when the list is incomplete; the displayed and stored response body is not truncated by this list limit.

| Action | macOS | Windows / Linux |
|---|---|---|
| Command palette | `⌘K` | `Ctrl+K` |
| Settings | `⌘,` | `Ctrl+,` |
| Find in page | `⌘F` | `Ctrl+F` |
| Send current request | `⌘Enter` | `Ctrl+Enter` |
| Close current panel | `Esc` | `Esc` |
| Navigate back | `⌥←` | `Alt+←` |

Use `npm run typecheck` and `npm run build` when changing the renderer. `npm start` and the installer scripts build the renderer automatically.
