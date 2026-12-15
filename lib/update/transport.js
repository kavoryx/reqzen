'use strict';
// The network side of updates (step S68): fetch the feed and download an installer, nothing else.
// HTTPS only (plain HTTP to this computer when `allowLoopback` is set, for tests); at most 3 redirects, each of which must
// also be allowed; a hard size cap; a time limit; no cookies, no credentials. The installer is written to a ".part" file and
// renamed only when it is complete, so a half-downloaded file is never mistaken for an installer.
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const { isAllowedUrl } = require('./feed');

function open(url, options, redirects, onResponse, onError) {
  if (!isAllowedUrl(url, options)) { onError(new Error('The address is not allowed.')); return; }
  const client = url.startsWith('https:') ? https : http;
  const request = client.get(url, { headers: { 'User-Agent': 'Reqzen-updater', Accept: '*/*' }, timeout: options.timeoutMs }, (response) => {
    if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
      response.resume();
      if (redirects >= 3) { onError(new Error('Too many redirects.')); return; }
      let next;
      try { next = new URL(response.headers.location, url).href; } catch { onError(new Error('Bad redirect.')); return; }
      open(next, options, redirects + 1, onResponse, onError);
      return;
    }
    if (response.statusCode !== 200) { response.resume(); onError(new Error(`The server answered ${response.statusCode}.`)); return; }
    onResponse(response);
  });
  request.on('timeout', () => request.destroy(new Error('The server took too long.')));
  request.on('error', onError);
}

function createTransport({ allowLoopback = false, timeoutMs = 30000 } = {}) {
  const options = { allowLoopback, timeoutMs };
  return {
    fetchText(url, { maxBytes = 512 * 1024 } = {}) {
      return new Promise((resolve, reject) => {
        open(url, options, 0, (response) => {
          const chunks = [];
          let size = 0;
          response.on('data', (chunk) => { size += chunk.length; if (size > maxBytes) { response.destroy(new Error('The answer is too large.')); return; } chunks.push(chunk); });
          response.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
          response.on('error', reject);
        }, reject);
      });
    },
    downloadFile(url, file, { maxBytes }) {
      return new Promise((resolve, reject) => {
        const part = `${file}.part`;
        open(url, options, 0, (response) => {
          const out = fs.createWriteStream(part, { mode: 0o600 });
          let size = 0;
          const fail = (error) => { out.destroy(); fs.rmSync(part, { force: true }); reject(error); };
          response.on('data', (chunk) => { size += chunk.length; if (size > maxBytes) response.destroy(new Error('The installer is larger than the feed says.')); });
          response.on('error', fail);
          out.on('error', fail);
          response.pipe(out);
          out.on('finish', () => { try { fs.renameSync(part, file); resolve(); } catch (error) { fail(error); } });
        }, reject);
      });
    },
  };
}

module.exports = { createTransport };
