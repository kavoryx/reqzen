'use strict';
// reqzen mcp: the MCP bridge from the command line (step S44). It is the same bridge as scripts/reqzen-mcp.js; the address and secret come
// from REQZEN_MCP_URL and REQZEN_MCP_SECRET, shown in the app under Agents. Nothing is printed to stdout except protocol messages.
const { runBridge } = require('../../lib/mcp/bridgeMain');
const { EXIT } = require('../errors');

async function mcp({ env, stdin, stdout, stderr }) {
  const code = await runBridge({ env, stdin, stdout, stderr });
  return { exit: code === 2 ? EXIT.CONFIG : EXIT.OK, raw: true };
}
module.exports = { mcp };
