// When does an access token expire? Read from a JWT `exp` claim or from the token response's `expires_in`.
// Only a timestamp is returned; the token value is never logged or stored here. The JWT is not verified: this is for display.
function decodeJwtPayload(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    const json = Buffer.from(parts[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
    const payload = JSON.parse(json);
    return payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : null;
  } catch { return null; }
}

/** Returns { expiresAt (ms since epoch), source: 'jwt' | 'response' } or null when the expiry is unknown. */
function tokenExpiry(token, responseBody, now = Date.now()) {
  const payload = decodeJwtPayload(token);
  if (payload && typeof payload.exp === 'number' && Number.isFinite(payload.exp) && payload.exp > 0) {
    return { expiresAt: Math.round(payload.exp * 1000), source: 'jwt' };
  }
  if (typeof responseBody === 'string') {
    try {
      const data = JSON.parse(responseBody);
      const raw = data && typeof data === 'object' ? data.expires_in ?? data.expiresIn : undefined;
      const seconds = typeof raw === 'string' && /^\d+$/.test(raw.trim()) ? Number(raw) : raw;
      if (typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0 && seconds < 10 * 365 * 24 * 3600) {
        return { expiresAt: now + Math.round(seconds * 1000), source: 'response' };
      }
    } catch { /* not JSON: expiry unknown */ }
  }
  return null;
}

module.exports = { tokenExpiry, decodeJwtPayload };
