// Generates a throw-away certificate authority and certificates with the openssl command line. Returns null when openssl is missing.
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

function makeCerts() {
  try { execFileSync('openssl', ['version'], { stdio: 'ignore' }); } catch { return null; }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'certs-'));
  const run = (...args) => execFileSync('openssl', args, { cwd: dir, stdio: 'ignore' });
  const read = (n) => fs.readFileSync(path.join(dir, n), 'utf8');
  run('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'ca.key', '-out', 'ca.pem', '-subj', '/CN=Test CA', '-days', '2');
  const leaf = (name, san, ext = 'serverAuth') => {
    fs.writeFileSync(path.join(dir, `${name}.ext`), `subjectAltName=${san}\nextendedKeyUsage=${ext}\n`);
    run('req', '-newkey', 'rsa:2048', '-nodes', '-keyout', `${name}.key`, '-out', `${name}.csr`, '-subj', `/CN=${name}`);
    run('x509', '-req', '-in', `${name}.csr`, '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-out', `${name}.pem`, '-days', '2', '-extfile', `${name}.ext`);
  };
  leaf('server', 'IP:127.0.0.1');
  leaf('wronghost', 'DNS:other.test');
  leaf('client', 'DNS:client.test', 'clientAuth');
  run('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'self.key', '-out', 'self.pem', '-subj', '/CN=self', '-days', '2', '-addext', 'subjectAltName=IP:127.0.0.1');
  return {
    ca: read('ca.pem'),
    server: { cert: read('server.pem'), key: read('server.key') },
    wronghost: { cert: read('wronghost.pem'), key: read('wronghost.key') },
    client: { cert: read('client.pem'), key: read('client.key') },
    self: { cert: read('self.pem'), key: read('self.key') },
  };
}

module.exports = { makeCerts };
