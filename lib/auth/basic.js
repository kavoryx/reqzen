'use strict';

// HTTP Basic (RFC 7617): "Basic " plus base64 of user:password, as UTF-8.

function basicHeader(username, password) {
  const user = String(username ?? '');
  const pass = String(password ?? '');
  if (!user) throw new Error('Enter a user name.');
  if (user.includes(':')) throw new Error('A Basic user name cannot contain a colon.');
  if (/[\r\n]/.test(user + pass)) throw new Error('The credentials must not contain a line break.');
  return `Basic ${Buffer.from(`${user}:${pass}`, 'utf8').toString('base64')}`;
}

module.exports = { basicHeader };
