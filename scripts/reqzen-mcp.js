#!/usr/bin/env node
'use strict';
// Starts the Reqzen MCP bridge for an assistant (step S43). The assistant runs this program and talks to it over stdio; it forwards each
// message to the running Reqzen app on this computer. The address and the session secret come from the environment, as shown in Reqzen
// under Agents > Use with an assistant. Nothing is read from disk and nothing leaves the loopback address. `reqzen mcp` does the same.
const { runBridge } = require('../lib/mcp/bridgeMain');

runBridge().then((code) => { process.exitCode = code; });
