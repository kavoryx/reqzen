// All Home ask-bar copy lives here (doc 09 master prompt). Nothing on this screen contacts the network.
import type { InputKind } from '../../ingest.mjs';

export const askStrings = {
  label: 'Ask Reqzen, or paste anything',
  hint: 'Paste a curl command, a Git address, an OpenAPI file or a question. Nothing leaves this computer until you choose an action.',
  placeholder: 'Try: list the orders for customer 15 — or paste a curl command',
  chooseFile: 'Choose a file…',
  clear: 'Clear',
  dropTitle: 'Drop to inspect',
  dropBody: 'The file is read on this computer. It is not uploaded or run.',
  detected: 'Detected',
  didYouMean: 'Did you mean…',
  treatAsText: 'Treat it as a question',
  chatOff: 'Chat is turned off, so questions cannot be sent.',
  needsChoice: 'Pick one of the options to go on.',
  binary: 'This looks like a binary file. Reqzen cannot read it here.',
  tooLarge: 'This file is too large to inspect here.',
  folderDropped: 'A folder was dropped. Choose it again in the folder picker to scan it.',
  importLater: 'Importing this kind of file is not available yet.',
  noNetwork: 'Nothing was sent anywhere.',
} as const;

export interface ActionCopy { label: string; available: boolean; note?: string }

export const kindCopy: Record<InputKind, ActionCopy> = {
  text: { label: 'Ask Reqzen', available: true },
  curl: { label: 'Open in request editor', available: true },
  'repo-url': { label: 'Scan from GitHub', available: true },
  'project-folder': { label: 'Choose folder to scan', available: true, note: 'A folder picker opens; the typed path is not used automatically.' },
  openapi: { label: 'Import OpenAPI file', available: false, note: askStrings.importLater },
  'graphql-sdl': { label: 'Import GraphQL schema', available: false, note: askStrings.importLater },
  postman: { label: 'Import Postman collection', available: false, note: askStrings.importLater },
  insomnia: { label: 'Import Insomnia export', available: false, note: askStrings.importLater },
  bruno: { label: 'Import Bruno collection', available: false, note: askStrings.importLater },
  har: { label: 'Import HAR capture', available: false, note: askStrings.importLater },
};

export const kindNames: Record<InputKind, string> = {
  text: 'question', curl: 'curl command', 'repo-url': 'Git repository', 'project-folder': 'project folder', openapi: 'OpenAPI document',
  'graphql-sdl': 'GraphQL schema', postman: 'Postman collection', insomnia: 'Insomnia export', bruno: 'Bruno file', har: 'HAR capture',
};

// Sample workspace (step S41). The name must match lib/sample/manager.js (a test checks it).
export const SAMPLE_NAME = 'Sample workspace';

export const sampleStrings = {
  stripTitle: 'New here? Try the sample workspace',
  stripBody: 'A small shop API (REST and GraphQL) that runs on this computer only. No project, no account, no network.',
  open: 'Open the sample (30 s)',
  continue: 'Continue with the sample',
  remove: 'Remove sample',
  starting: 'Starting the sample…',
  opened: 'Sample workspace opened. The tour is in the corner.',
  removed: 'The sample workspace was removed.',
  failed: 'The sample workspace could not be started.',
  tourTitle: 'Sample tour',
  tourDone: 'You have been through the tour. Scan your own project whenever you are ready.',
  hide: 'Hide tour',
  show: 'Show tour',
  showMe: 'Show me',
  doneWord: 'Done',
} as const;

export const tourSteps: Record<'browse' | 'send' | 'environment' | 'ask' | 'save', { title: string; hint: string; action?: string }> = {
  browse: { title: 'Browse the catalog', hint: 'Open any API in the catalog to see its request.', action: 'Open the catalog' },
  send: { title: 'Send a request', hint: 'Press Send on an API. The sample answers right away.' },
  environment: { title: 'Change the environment', hint: 'Pick “Sample (staging)” in the top bar or in the request’s Environment box, then send again. The answer says which environment replied.' },
  ask: { title: 'Ask Reqzen', hint: 'Open the chat and ask for something, for example “list the orders”.', action: 'Open the chat' },
  save: { title: 'Save an API', hint: 'Add an API to your Library with the star, so you can find it again.' },
};

// Discovered projects, checklist and returning dashboard (step S42).
export const homeStrings = {
  foundTitle: 'Found on this computer',
  foundNote: 'Only folder names in common code folders were read. Nothing is opened or sent until you choose Scan.',
  foundHide: 'Hide',
  counting: 'Counting APIs…',
  countApis: 'Count APIs',
  scan: 'Scan',
  scanning: 'Scanning…',
  noEndpoints: 'No endpoints found',
  apis: (n: number) => `${n} ${n === 1 ? 'API' : 'APIs'}`,
  inFolder: (name: string) => `in ${name}`,
  checklistTitle: 'Getting started',
  checklistDismiss: 'Dismiss',
  checklistProgress: (done: number, total: number) => `${done} of ${total} done`,
  returningTitle: 'Pick up where you left off',
  flowsTitle: 'Saved chat flows',
  chatsTitle: 'Recent chats',
  noFlows: 'No saved flows yet. After a chat run, choose “Save as flow”.',
  noChats: 'No chats yet. Ask a question in the bar above, or press ⌘J.',
  openChat: 'Open chat',
  shortcutsTitle: 'Shortcuts',
} as const;

export const checklistTasks: Record<'scan' | 'environment' | 'call' | 'save' | 'ask', { title: string; hint: string }> = {
  scan: { title: 'Open or scan a catalog', hint: 'Scan a project, open a snapshot or try the sample.' },
  environment: { title: 'Choose an environment', hint: 'Pick the environment a request should go to.' },
  call: { title: 'Make a first call', hint: 'Send any request and get a 2xx answer.' },
  save: { title: 'Save an API', hint: 'Add one to your Library with the star.' },
  ask: { title: 'Ask the chat', hint: 'Open the chat and send a message.' },
};
