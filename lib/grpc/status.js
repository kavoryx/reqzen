// gRPC status codes and the rules for metadata and deadlines.
const NAMES = ['OK', 'CANCELLED', 'UNKNOWN', 'INVALID_ARGUMENT', 'DEADLINE_EXCEEDED', 'NOT_FOUND', 'ALREADY_EXISTS', 'PERMISSION_DENIED', 'RESOURCE_EXHAUSTED', 'FAILED_PRECONDITION', 'ABORTED', 'OUT_OF_RANGE', 'UNIMPLEMENTED', 'INTERNAL', 'UNAVAILABLE', 'DATA_LOSS', 'UNAUTHENTICATED'];
const nameOf = (code) => (Number.isInteger(code) && NAMES[code]) || `UNKNOWN_CODE_${code}`;

const RESERVED_METADATA = new Set(['content-type', 'te', 'user-agent', 'host', 'content-length', 'connection', 'transfer-encoding', 'trailer', 'upgrade', 'keep-alive', 'proxy-connection']);

/** Checks a metadata object and returns the headers to send, or throws an error that says what is wrong. Names are lower case; `-bin` values are base64. */
function checkMetadata(metadata) {
  const out = {};
  for (const [rawName, rawValue] of Object.entries(metadata || {})) {
    const name = rawName.trim().toLowerCase();
    const value = String(rawValue);
    if (!/^[0-9a-z_.-]+$/.test(name)) throw new Error(`"${rawName}" is not a valid metadata name. Use lower-case letters, digits, "-", "_" and ".".`);
    if (name.startsWith('grpc-')) throw new Error(`${name}: names starting with grpc- are reserved.`);
    if (RESERVED_METADATA.has(name)) throw new Error(`${name}: this header is set by Reqzen.`);
    if (name.endsWith('-bin')) { if (!/^[A-Za-z0-9+/=_-]*$/.test(value)) throw new Error(`${name}: a -bin value must be base64.`); }
    else if (!/^[\x20-\x7e]*$/.test(value)) throw new Error(`${name}: the value must be plain printable text (use a name ending in -bin for binary).`);
    out[name] = value;
  }
  return out;
}

/** The grpc-timeout header for a deadline in milliseconds (at most 8 digits, so larger values use seconds). */
function timeoutHeader(ms) {
  const n = Math.max(1, Math.floor(ms));
  return n <= 99999999 ? `${n}m` : `${Math.min(99999999, Math.ceil(n / 1000))}S`;
}

/** A call is a write unless its name starts with Get or List. This is an assumption the user can change. */
function defaultCallClass(rpcName) { return /^(Get|List)/.test(String(rpcName || '')) ? 'read' : 'write'; }

module.exports = { NAMES, nameOf, checkMetadata, timeoutHeader, defaultCallClass };
