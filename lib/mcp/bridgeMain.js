'use strict';
// The stdio-to-loopback bridge as a function (step S44), used by scripts/reqzen-mcp.js and by `reqzen mcp`. It reads the address and the
// session secret from the environment, forwards each message to the running Reqzen app over loopback, and never touches disk or any
// other address. Returns 2 for a configuration problem, otherwise resolves to 0 when the input ends.
const http = require('node:http');
const { bridgeStdio } = require('./server');

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

function makePost(url, secret) {
  return (message) => new Promise((resolve, reject) => {
    const body = JSON.stringify(message);
    const req = http.request(url, { method: 'POST', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), authorization: `Bearer ${secret}` } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => { if (res.statusCode === 202) return resolve(null); try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch (e) { reject(e); } });
    });
    req.on('error', reject);
    req.setTimeout(120000, () => req.destroy(new Error('timeout')));
    req.end(body);
  });
}

async function runBridge({ env = process.env, stdin = process.stdin, stdout = process.stdout, stderr = process.stderr, post } = {}) {
  let url;
  try { url = new URL(env.REQZEN_MCP_URL || ''); } catch { url = null; }
  const secret = env.REQZEN_MCP_SECRET || '';
  if (!url || url.protocol !== 'http:' || !LOOPBACK_HOSTS.has(url.hostname) || !secret) {
    stderr.write('Set REQZEN_MCP_URL (a loopback address) and REQZEN_MCP_SECRET, as shown in Reqzen under Agents.\n');
    return 2;
  }
  await bridgeStdio({ input: stdin, output: stdout, post: post || makePost(url, secret) }).done();
  return 0;
}

module.exports = { runBridge, makePost };
