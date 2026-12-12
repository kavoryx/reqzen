// The command registry (step S50). One list of commands that the application menu, the command palette,
// the shortcut display and (later) context menus all read, so a shortcut can never mean two things and
// every label matches on every platform. Pure data and functions: no Electron here, so it is testable.
//
//   accel   portable accelerator, "Mod" = Command on macOS and Ctrl elsewhere ("Mod+K", "Alt+ArrowLeft"),
//           or { mac, win } when the platforms differ. A command with no accel has no shortcut.
//   pref    the key in the user's saved shortcuts (preferences.shortcuts) that overrides `accel`.
//   keys    who handles the key press: 'page' (the renderer's keydown handler; the menu only shows it) or
//           'menu' (Electron handles it). Either way the menu item runs the same action.
//   target  'page' (sent to the renderer as command:run), 'main' (a handler in the main process) or 'role' (Electron).
//   enabled (state) => boolean; state is { requestOpen, snapshotLoaded, chatEnabled }.

const has = (key) => (state) => Boolean(state && state[key]);

const COMMANDS = [
  // App and window
  { id: 'app.about', label: 'About Reqzen', target: 'role', role: 'about' },
  { id: 'app.settings', label: 'Settings…', target: 'page', keys: 'page', accel: 'Mod+,', pref: 'settings' },
  { id: 'app.services', label: 'Services', target: 'role', role: 'services' },
  { id: 'app.hide', label: 'Hide Reqzen', target: 'role', role: 'hide', accel: { mac: 'Mod+H' } },
  { id: 'app.hideOthers', label: 'Hide Others', target: 'role', role: 'hideOthers', accel: { mac: 'Alt+Mod+H' } },
  { id: 'app.unhide', label: 'Show All', target: 'role', role: 'unhide' },
  { id: 'app.quit', label: 'Quit Reqzen', target: 'role', role: 'quit', accel: { mac: 'Mod+Q', win: 'Ctrl+Q' } },
  { id: 'window.new', label: 'New Window', target: 'main', keys: 'menu', accel: 'Mod+Shift+N' },
  { id: 'window.close', label: 'Close', target: 'main', keys: 'menu', accel: 'Mod+W' },
  { id: 'window.minimize', label: 'Minimize', target: 'role', role: 'minimize', accel: { mac: 'Mod+M' } },
  { id: 'window.zoom', label: 'Zoom', target: 'role', role: 'zoom' },
  { id: 'window.front', label: 'Bring All to Front', target: 'role', role: 'front' },
  // File
  { id: 'snapshot.open', label: 'Open snapshot…', target: 'page', keys: 'page', accel: 'Mod+O', pref: 'snapshot' },
  { id: 'snapshot.remove', label: 'Remove loaded snapshot…', target: 'main', enabled: has('snapshotLoaded') },
  // Edit
  { id: 'edit.undo', label: 'Undo', target: 'role', role: 'undo', accel: 'Mod+Z' },
  { id: 'edit.redo', label: 'Redo', target: 'role', role: 'redo', accel: { mac: 'Shift+Mod+Z', win: 'Ctrl+Y' } },
  { id: 'edit.cut', label: 'Cut', target: 'role', role: 'cut', accel: 'Mod+X' },
  { id: 'edit.copy', label: 'Copy', target: 'role', role: 'copy', accel: 'Mod+C' },
  { id: 'edit.paste', label: 'Paste', target: 'role', role: 'paste', accel: 'Mod+V' },
  { id: 'edit.selectAll', label: 'Select All', target: 'role', role: 'selectAll', accel: 'Mod+A' },
  { id: 'find.open', label: 'Find…', target: 'page', keys: 'page', accel: 'Mod+F', pref: 'find' },
  // View and go
  { id: 'palette.toggle', label: 'Command palette', target: 'page', keys: 'page', accel: 'Mod+K', pref: 'command' },
  { id: 'chat.toggle', label: 'Chat', target: 'page', keys: 'page', accel: 'Mod+J', enabled: has('chatEnabled') },
  { id: 'nav.home', label: 'Go to Home', target: 'page', keys: 'page', accel: 'Alt+ArrowLeft' },
  { id: 'view.reload', label: 'Reload', target: 'role', role: 'reload', accel: 'Mod+R' },
  { id: 'view.forceReload', label: 'Force Reload', target: 'role', role: 'forceReload', accel: 'Shift+Mod+R' },
  { id: 'view.devTools', label: 'Toggle Developer Tools', target: 'role', role: 'toggleDevTools', accel: { mac: 'Alt+Mod+I', win: 'Ctrl+Shift+I' } },
  { id: 'view.zoomReset', label: 'Actual Size', target: 'role', role: 'resetZoom', keys: 'menu', accel: 'Mod+0' },
  { id: 'view.zoomIn', label: 'Zoom In', target: 'role', role: 'zoomIn', keys: 'menu', accel: 'Mod+=' },
  { id: 'view.zoomOut', label: 'Zoom Out', target: 'role', role: 'zoomOut', keys: 'menu', accel: 'Mod+-' },
  { id: 'view.fullScreen', label: 'Toggle Full Screen', target: 'role', role: 'togglefullscreen', accel: { mac: 'Ctrl+Mod+F', win: 'F11' } },
  // Request
  { id: 'request.new', label: 'New request', target: 'page', keys: 'page', accel: 'Mod+N', pref: 'newRequest' },
  { id: 'request.send', label: 'Send request', target: 'page', keys: 'page', accel: 'Mod+Enter', pref: 'send', enabled: has('requestOpen') },
  // Help
  { id: 'help.open', label: 'Reqzen Help', target: 'page', keys: 'page', accel: { mac: 'Mod+/', win: 'F1' } },
  { id: 'help.shortcuts', label: 'Keyboard shortcuts', target: 'page' },
];

const byId = new Map(COMMANDS.map((command) => [command.id, command]));

/** The menu layout per platform: ids, or '-' for a separator. Windows and Linux share the Windows layout. */
const VIEW = ['palette.toggle', 'chat.toggle', 'nav.home', '-', 'view.reload', 'view.forceReload', 'view.devTools', '-', 'view.zoomReset', 'view.zoomIn', 'view.zoomOut', 'view.fullScreen'];
const EDIT = ['edit.undo', 'edit.redo', '-', 'edit.cut', 'edit.copy', 'edit.paste', 'edit.selectAll', '-', 'find.open'];
const MENU_LAYOUT = {
  mac: [
    { label: 'Reqzen', items: ['app.about', '-', 'app.settings', '-', 'app.services', '-', 'app.hide', 'app.hideOthers', 'app.unhide', '-', 'app.quit'] },
    { label: 'File', items: ['snapshot.open', 'snapshot.remove', '-', 'window.new', 'window.close'] },
    { label: 'Edit', items: EDIT },
    { label: 'View', items: VIEW },
    { label: 'Request', items: ['request.new', 'request.send'] },
    { label: 'Window', items: ['window.minimize', 'window.zoom', '-', 'window.front'] },
    { label: 'Help', items: ['help.open', 'help.shortcuts'] },
  ],
  win: [
    { label: 'File', items: ['app.settings', 'snapshot.open', 'snapshot.remove', '-', 'window.new', 'window.close', 'app.quit'] },
    { label: 'Edit', items: EDIT },
    { label: 'View', items: VIEW },
    { label: 'Request', items: ['request.new', 'request.send'] },
    { label: 'Help', items: ['help.open', 'help.shortcuts'] },
  ],
};
MENU_LAYOUT.linux = MENU_LAYOUT.win;

const platformKey = (platform) => (platform === 'mac' || platform === 'darwin' ? 'mac' : 'win');

/** The portable accelerator for a command on a platform ('Mod+K'), after the user's own shortcuts. '' when none. */
function resolveAccelerator(command, platform, shortcuts) {
  if (command.pref && shortcuts && typeof shortcuts[command.pref] === 'string' && shortcuts[command.pref].trim()) return shortcuts[command.pref].trim();
  const accel = command.accel;
  if (!accel) return '';
  if (typeof accel === 'string') return accel;
  return accel[platformKey(platform)] || '';
}

const MODIFIER_ORDER = ['Ctrl', 'Alt', 'Shift', 'Cmd'];

/** Normalise an accelerator so that equal shortcuts compare equal: Mod becomes Cmd or Ctrl, modifiers are sorted, case is folded. */
function normaliseAccelerator(accelerator, platform) {
  if (!accelerator) return '';
  const mac = platformKey(platform) === 'mac';
  const parts = accelerator.split('+');
  const key = parts.pop();
  const modifiers = new Set();
  for (const part of parts) {
    if (part === 'Mod' || part === 'CmdOrCtrl') modifiers.add(mac ? 'Cmd' : 'Ctrl');
    else if (part === 'Meta' || part === 'Cmd' || part === 'Command' || part === 'Super') modifiers.add('Cmd');
    else if (part === 'Control') modifiers.add('Ctrl');
    else if (part === 'Option') modifiers.add('Alt');
    else modifiers.add(part);
  }
  return [...MODIFIER_ORDER.filter((modifier) => modifiers.has(modifier)), key.length === 1 ? key.toUpperCase() : key].join('+');
}

const ELECTRON_KEYS = { Mod: 'CmdOrCtrl', Meta: 'Command', Enter: 'Return', ArrowLeft: 'Left', ArrowRight: 'Right', ArrowUp: 'Up', ArrowDown: 'Down' };
/** Electron accelerator text for a portable one ("Mod+Enter" becomes "CmdOrCtrl+Return"). */
function toElectronAccelerator(accelerator) {
  if (!accelerator) return undefined;
  return accelerator.split('+').map((part) => ELECTRON_KEYS[part] || part).join('+');
}

const MAC_SYMBOLS = { Mod: '⌘', Meta: '⌘', Alt: '⌥', Shift: '⇧', Ctrl: '⌃', ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Enter: '↵' };
const WIN_WORDS = { Mod: 'Ctrl', Meta: 'Win', ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓' };
/** Text to show for a shortcut: symbols on macOS, words with plus signs elsewhere. Mirrors the renderer's shortcut(). */
function displayAccelerator(accelerator, platform) {
  if (!accelerator) return '';
  const mac = platformKey(platform) === 'mac';
  return accelerator.split('+').map((part) => (mac ? MAC_SYMBOLS : WIN_WORDS)[part] || part).join(mac ? ' ' : '+');
}

/** Shortcuts used by more than one command on a platform. An empty list means no conflicts. */
function findConflicts(platform, shortcuts) {
  const seen = new Map();
  for (const command of COMMANDS) {
    const accelerator = normaliseAccelerator(resolveAccelerator(command, platform, shortcuts), platform);
    if (!accelerator) continue;
    if (!seen.has(accelerator)) seen.set(accelerator, []);
    seen.get(accelerator).push(command.id);
  }
  return [...seen.entries()].filter(([, ids]) => ids.length > 1).map(([accelerator, ids]) => ({ accelerator, ids }));
}

function isEnabled(command, state) {
  return typeof command.enabled === 'function' ? command.enabled(state) === true : true;
}

/** What the renderer needs: label, shortcut text, and whether it is enabled now. Roles are the platform's own and are left out. */
function listForRenderer(platform, shortcuts, state) {
  return COMMANDS.filter((command) => command.target !== 'role').map((command) => {
    const accelerator = resolveAccelerator(command, platform, shortcuts);
    return { id: command.id, label: command.label, accelerator, keys: displayAccelerator(accelerator, platform), enabled: isEnabled(command, state) };
  });
}

/**
 * The Electron menu template for a platform. `run(id)` is called when a page or main command is chosen;
 * roles are left to Electron. Pure: nothing here touches Electron, so a snapshot test can pin it.
 */
function buildMenuTemplate({ platform, shortcuts, state, run }) {
  const layout = MENU_LAYOUT[platformKey(platform) === 'mac' ? 'mac' : 'win'];
  return layout.map((menu) => ({
    label: menu.label,
    submenu: menu.items.map((id) => {
      if (id === '-') return { type: 'separator' };
      const command = byId.get(id);
      if (!command) throw new Error(`Menu refers to an unknown command: ${id}`);
      const accelerator = toElectronAccelerator(resolveAccelerator(command, platform, shortcuts));
      if (command.target === 'role') {
        const item = { role: command.role };
        if (accelerator && ['resetZoom', 'zoomIn', 'zoomOut'].includes(command.role)) item.accelerator = accelerator;
        return item;
      }
      const item = { id: command.id, label: command.label, enabled: isEnabled(command, state), click: () => run(command.id) };
      if (accelerator) {
        item.accelerator = accelerator;
        // The page already handles these keys (and the user can change them); the menu only shows the shortcut.
        if (command.keys === 'page') item.registerAccelerator = false;
      }
      return item;
    }),
  }));
}

/** A plain-text copy of a template, for snapshot tests. */
function describeTemplate(template) {
  return template.map((menu) => ({
    label: menu.label,
    items: menu.submenu.map((item) => {
      if (item.type === 'separator') return '---';
      if (item.role) return `role:${item.role}${item.accelerator ? ` [${item.accelerator}]` : ''}`;
      return `${item.id} "${item.label}"${item.accelerator ? ` [${item.accelerator}]` : ''}${item.registerAccelerator === false ? ' (shown only)' : ''}${item.enabled ? '' : ' (disabled)'}`;
    }),
  }));
}

module.exports = {
  COMMANDS, MENU_LAYOUT, byId, resolveAccelerator, normaliseAccelerator, toElectronAccelerator, displayAccelerator,
  findConflicts, isEnabled, listForRenderer, buildMenuTemplate, describeTemplate,
};
