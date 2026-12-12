'use strict';

// An API key placed in a header, the query string or a cookie. Pure: it returns what to add; the caller sends it.

const TOKEN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]{1,100}$/;
const FORBIDDEN_HEADERS = new Set(['host', 'content-length', 'connection', 'transfer-encoding', 'cookie', 'proxy-authorization', 'x-target-authorization']);
const PLACEMENTS = ['header', 'query', 'cookie'];

function checkApiKey(input) {
  const problems = [];
  const placement = PLACEMENTS.includes(input && input.placement) ? input.placement : 'header';
  const name = String((input && input.name) || '').trim();
  const value = String((input && input.value) ?? '');
  if (!name) problems.push('Enter the name of the key (for example X-API-Key).');
  if (placement !== 'query' && name && !TOKEN.test(name)) problems.push('The name may use only letters, digits and these characters: ! # $ % & \' * + - . ^ _ ` | ~');
  if (placement === 'query' && name.length > 100) problems.push('The name must be 100 characters or fewer.');
  if (placement === 'header' && FORBIDDEN_HEADERS.has(name.toLowerCase())) problems.push(`${name} cannot be set here.`);
  if (!value) problems.push('Enter the key.');
  if (/[\r\n]/.test(value) || value.length > 4000) problems.push('The key is not allowed.');
  if (placement === 'cookie' && /[;,\s"\\]/.test(value)) problems.push('A cookie value cannot contain spaces, semicolons, commas, quotes or backslashes.');
  return { placement, name, value, problems };
}

/** Returns { headers, url } to merge into the final request. A same-name query parameter is replaced, never duplicated. */
function applyApiKey(request, input) {
  const checked = checkApiKey(input);
  if (checked.problems.length) throw new Error(checked.problems[0]);
  const { placement, name, value } = checked;
  if (placement === 'header') return { headers: { [name]: value }, url: request.url };
  if (placement === 'query') {
    const url = new URL(request.url);
    url.searchParams.delete(name);
    url.searchParams.append(name, value);
    return { headers: {}, url: url.toString() };
  }
  const existing = Object.entries(request.headers || {}).find(([key]) => key.toLowerCase() === 'cookie');
  return { headers: { Cookie: existing && existing[1] ? `${existing[1]}; ${name}=${value}` : `${name}=${value}` }, url: request.url };
}

module.exports = { checkApiKey, applyApiKey, PLACEMENTS };
