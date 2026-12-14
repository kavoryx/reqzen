// Maps Node TLS and proxy failures to catalogue codes (lib/errors/catalog.js) with a specific next step.
const { catalog } = require('../errors/AppError');

const BY_CODE = {
  CERT_HAS_EXPIRED: 'E_TLS_EXPIRED',
  CERT_NOT_YET_VALID: 'E_TLS_EXPIRED',
  DEPTH_ZERO_SELF_SIGNED_CERT: 'E_TLS_SELF_SIGNED',
  SELF_SIGNED_CERT_IN_CHAIN: 'E_TLS_SELF_SIGNED',
  ERR_TLS_CERT_ALTNAME_INVALID: 'E_TLS_HOSTNAME',
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: 'E_TLS_UNKNOWN_CA',
  UNABLE_TO_GET_ISSUER_CERT_LOCALLY: 'E_TLS_UNKNOWN_CA',
  UNABLE_TO_GET_ISSUER_CERT: 'E_TLS_UNKNOWN_CA',
  ERR_TLS_HANDSHAKE_TIMEOUT: 'E_TLS_HANDSHAKE',
  EPROTO: 'E_TLS_HANDSHAKE',
  ERR_SSL_WRONG_VERSION_NUMBER: 'E_TLS_HANDSHAKE',
  ERR_SSL_SSLV3_ALERT_HANDSHAKE_FAILURE: 'E_TLS_HANDSHAKE',
};

/** @returns {{code: string, title: string, nextStep: string} | null} null when the error is not a TLS or proxy failure */
function explain(error) {
  const raw = error && typeof error.code === 'string' ? error.code : '';
  const text = error && typeof error.message === 'string' ? error.message : '';
  let code = BY_CODE[raw] || '';
  if (!code && /wrong version number|handshake failure|alert handshake/i.test(text)) code = 'E_TLS_HANDSHAKE';
  if (!code && error && error.proxy === true) code = 'E_PROXY';
  if (!code) return null;
  return { code, title: catalog[code].title, nextStep: catalog[code].remediation };
}

module.exports = { explain, BY_CODE };
