'use strict';
// The "Use with an assistant" snippet (step S43): the JSON an assistant's settings need to start the Reqzen bridge. It holds the session
// secret, so the app shows it only on request and says so. The secret stops working when the session closes or the app quits.
const path = require('node:path');

function buildSnippet({ url, secret, scriptPath, nodePath = 'node' }) {
  const config = { mcpServers: { reqzen: { command: nodePath, args: [scriptPath || path.join('scripts', 'reqzen-mcp.js')], env: { REQZEN_MCP_URL: url, REQZEN_MCP_SECRET: secret } } } };
  return { json: JSON.stringify(config, null, 2), warning: 'This contains the session secret. Anyone who has it can use this profile until you close the session or quit Reqzen. Keep it out of shared files and repositories.' };
}

module.exports = { buildSnippet };
