'use strict';
// A small CSV reader for `--data` (step S44): a header row of parameter names, then one row per run. Quoted fields, doubled quotes and
// newlines inside quotes work. Limits keep a bad file from using the computer: 5 MB, 500 rows, 50 columns.
const MAX_BYTES = 5 * 1024 * 1024;
const MAX_ROWS = 500;
const MAX_COLUMNS = 50;

function parseCsv(text, { maxRows = MAX_ROWS } = {}) {
  if (typeof text !== 'string') throw new Error('The data file could not be read.');
  if (Buffer.byteLength(text, 'utf8') > MAX_BYTES) throw new Error('The data file is larger than 5 MB.');
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  const src = text.replace(/^﻿/, '');
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') { if (src[i + 1] === '"') { field += '"'; i += 1; } else quoted = false; } else field += ch;
    } else if (ch === '"' && field === '') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i += 1;
      row.push(field); field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
      if (rows.length > maxRows + 1) throw new Error(`The data file has more than ${maxRows} rows.`);
    } else field += ch;
  }
  if (quoted) throw new Error('A quoted value in the data file is not closed.');
  if (field !== '' || row.length > 0) { row.push(field); rows.push(row); }
  if (rows.length === 0) throw new Error('The data file is empty.');
  const header = rows[0].map((h) => h.trim());
  if (header.length > MAX_COLUMNS) throw new Error(`The data file has more than ${MAX_COLUMNS} columns.`);
  if (header.some((h) => !/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(h))) throw new Error('The first row must be parameter names (letters, digits and underscores).');
  if (new Set(header).size !== header.length) throw new Error('The first row repeats a name.');
  if (rows.length - 1 > maxRows) throw new Error(`The data file has more than ${maxRows} rows.`);
  return rows.slice(1).map((r, n) => {
    if (r.length > header.length) throw new Error(`Row ${n + 2} has more values than the header has names.`);
    return Object.fromEntries(header.map((name, i) => [name, r[i] === undefined ? '' : r[i]]));
  });
}

module.exports = { parseCsv, MAX_ROWS };
