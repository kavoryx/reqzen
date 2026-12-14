'use strict';

// Rows for the data-driven runner: CSV (RFC 4180: quotes, doubled quotes, CRLF, BOM) or a JSON array of flat objects.
// Column names become {{$capture.NAME}} values, so they must be valid capture names.

const NAME = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
const MAX_BYTES = 5 * 1024 * 1024;
const MAX_COLUMNS = 50;
const MAX_CELL = 2000;
const MAX_ROWS_HARD = 5000;

function parseCsvText(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  let touched = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i += 1; } else quoted = false; } else cell += ch;
      continue;
    }
    if (ch === '"' && cell === '') { quoted = true; touched = true; } else if (ch === ',') { row.push(cell); cell = ''; touched = true; } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      if (touched || cell !== '' || row.length) { row.push(cell); rows.push(row); }
      row = []; cell = ''; touched = false;
    } else { cell += ch; touched = true; }
  }
  if (quoted) return { problem: 'A quoted value is not closed.' };
  if (touched || cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return { rows };
}

/** Returns { ok, columns, rows, truncated, problems }. `limit` caps the rows kept (default 1,000). */
function parseRows(text, { format, limit = 1000 } = {}) {
  const cap = Math.max(1, Math.min(Number(limit) || 1000, MAX_ROWS_HARD));
  const source = String(text || '');
  if (Buffer.byteLength(source) > MAX_BYTES) return { ok: false, problems: ['The data is larger than 5 MB.'], columns: [], rows: [] };
  const clean = source.replace(/^﻿/, '');
  const kind = format === 'json' || (format !== 'csv' && /^\s*[[{]/.test(clean)) ? 'json' : 'csv';
  let columns = [];
  let records = [];
  if (kind === 'json') {
    let data;
    try { data = JSON.parse(clean); } catch { return { ok: false, problems: ['The data is not valid JSON.'], columns: [], rows: [] }; }
    if (!Array.isArray(data) || !data.every((item) => item && typeof item === 'object' && !Array.isArray(item))) return { ok: false, problems: ['JSON data must be a list of objects, one per row.'], columns: [], rows: [] };
    const seen = new Set();
    data.forEach((item) => Object.keys(item).forEach((key) => seen.add(key)));
    columns = [...seen];
    records = data.map((item) => columns.map((key) => (item[key] === null || item[key] === undefined ? '' : typeof item[key] === 'object' ? JSON.stringify(item[key]) : String(item[key]))));
  } else {
    const parsed = parseCsvText(clean);
    if (parsed.problem) return { ok: false, problems: [parsed.problem], columns: [], rows: [] };
    if (!parsed.rows.length) return { ok: false, problems: ['The data has no rows.'], columns: [], rows: [] };
    columns = parsed.rows[0].map((name) => name.trim());
    records = parsed.rows.slice(1);
  }
  const problems = [];
  if (!columns.length) problems.push('The data needs a header row with at least one column.');
  if (columns.length > MAX_COLUMNS) problems.push(`The data has more than ${MAX_COLUMNS} columns.`);
  columns.forEach((name) => { if (!NAME.test(name)) problems.push(`"${name.slice(0, 40)}" is not a usable column name. Start with a letter and use only letters, digits and _ (up to 40 characters).`); });
  if (new Set(columns.map((name) => name.toLowerCase())).size !== columns.length) problems.push('Two columns have the same name.');
  if (!records.length) problems.push('The data has a header but no rows.');
  records.forEach((record, index) => {
    if (record.length !== columns.length) problems.push(`Row ${index + 1} has ${record.length} values but there are ${columns.length} columns.`);
    else if (record.some((value) => value.length > MAX_CELL)) problems.push(`Row ${index + 1} has a value longer than ${MAX_CELL} characters.`);
  });
  if (problems.length) return { ok: false, problems: problems.slice(0, 10), columns, rows: [] };
  const truncated = records.length > cap;
  const rows = records.slice(0, cap).map((record) => Object.fromEntries(columns.map((name, i) => [name, record[i]])));
  return { ok: true, columns, rows, total: records.length, truncated, problems: [] };
}

module.exports = { parseRows, parseCsvText, MAX_ROWS_HARD, NAME };
