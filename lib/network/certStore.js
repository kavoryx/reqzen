// Extra certificate authorities and client certificates. CAs are added to Node's built-in list, never replace it.
// A client certificate's private key (or PFX file and passphrase) lives in the secrets store, not in the saved file.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const tls = require('tls');
const storage = require('../storage');

const MAX_ENTRIES = 50;
const PEM_BLOCK = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g;

/** Splits PEM text into validated certificate blocks. Throws a readable error when none is valid. */
function parseCertificates(pem) {
  const blocks = String(pem || '').match(PEM_BLOCK) || [];
  if (blocks.length === 0) throw new Error('No certificate found. Use a PEM file that contains -----BEGIN CERTIFICATE-----.');
  return blocks.map((block) => {
    let x;
    try { x = new crypto.X509Certificate(block); } catch { throw new Error('The certificate could not be read.'); }
    return { pem: block, subject: x.subject.replace(/\n/g, ', '), validTo: x.validTo, fingerprint: x.fingerprint256 };
  });
}

function createCertStore({ file, secrets }) {
  const read = () => {
    try {
      const d = storage.readJson(file);
      return { cas: Array.isArray(d.cas) ? d.cas : [], clients: Array.isArray(d.clients) ? d.clients : [] };
    } catch { return { cas: [], clients: [] }; }
  };
  const write = (d) => { fs.mkdirSync(path.dirname(file), { recursive: true }); storage.writeJson(file, { version: 1, ...d }); };
  const newId = () => crypto.randomUUID();
  const secretRef = (id, part) => `clientCert:${id}:${part}`;

  return {
    parseCertificates,
    /** Adds every certificate in a PEM text. Duplicates (same fingerprint) are skipped. */
    addCa(name, pem) {
      const parsed = parseCertificates(pem);
      const d = read();
      const added = [];
      for (const c of parsed) {
        if (d.cas.some((x) => x.fingerprint === c.fingerprint)) continue;
        if (d.cas.length >= MAX_ENTRIES) throw new Error(`You can keep up to ${MAX_ENTRIES} certificate authorities.`);
        const entry = { id: newId(), name: String(name || c.subject).slice(0, 100), pem: c.pem, subject: c.subject, validTo: c.validTo, fingerprint: c.fingerprint };
        d.cas.push(entry); added.push(entry.id);
      }
      write(d);
      return { added: added.length, skipped: parsed.length - added.length };
    },
    removeCa(id) { const d = read(); d.cas = d.cas.filter((c) => c.id !== id); write(d); },
    listCas() { return read().cas.map(({ pem, ...rest }) => rest); },
    /** Adds a client certificate: PEM cert + key, or a PFX (base64) with an optional passphrase. */
    addClientCertificate({ name, certPem, keyPem, pfxBase64, passphrase }) {
      const id = newId();
      const entry = { id, name: String(name || 'Client certificate').slice(0, 100), format: pfxBase64 ? 'pfx' : 'pem' };
      if (pfxBase64) {
        const pfx = Buffer.from(String(pfxBase64), 'base64');
        if (pfx.length === 0) throw new Error('The PFX file is empty.');
        try { tls.createSecureContext({ pfx, passphrase: passphrase || undefined }); } catch { throw new Error('The PFX file could not be opened. Check the passphrase.'); }
        secrets.set(secretRef(id, 'pfx'), String(pfxBase64));
        if (passphrase) secrets.set(secretRef(id, 'passphrase'), passphrase);
      } else {
        const [c] = parseCertificates(certPem);
        try { crypto.createPrivateKey(String(keyPem || '')); } catch { throw new Error('The private key could not be read.'); }
        Object.assign(entry, { certPem: c.pem, subject: c.subject, validTo: c.validTo });
        secrets.set(secretRef(id, 'key'), String(keyPem));
      }
      const d = read(); d.clients.push(entry); write(d);
      return { id, name: entry.name, format: entry.format };
    },
    removeClientCertificate(id) {
      for (const part of ['key', 'pfx', 'passphrase']) secrets.delete(secretRef(id, part));
      const d = read(); d.clients = d.clients.filter((c) => c.id !== id); write(d);
    },
    listClientCertificates() { return read().clients.map(({ certPem, ...rest }) => rest); },
    /** TLS options for one request: built-in plus added authorities, and the environment's client certificate if any. */
    tlsOptions(clientCertificateId) {
      const ca = [...tls.rootCertificates, ...read().cas.map((c) => c.pem)];
      const out = { ca };
      if (!clientCertificateId) return out;
      const entry = read().clients.find((c) => c.id === clientCertificateId);
      if (!entry) throw new Error('The client certificate chosen for this environment no longer exists.');
      if (entry.format === 'pfx') {
        out.pfx = Buffer.from(secrets.get(secretRef(entry.id, 'pfx')), 'base64');
        const pass = secrets.get(secretRef(entry.id, 'passphrase'));
        if (pass) out.passphrase = pass;
      } else {
        out.cert = entry.certPem;
        out.key = secrets.get(secretRef(entry.id, 'key'));
      }
      if ((out.pfx && out.pfx.length === 0) || (out.key === '')) throw new Error('The client certificate key is not available. Add the certificate again.');
      return out;
    },
  };
}

module.exports = { createCertStore, parseCertificates };
