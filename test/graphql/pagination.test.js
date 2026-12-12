const test = require('node:test');
const assert = require('node:assert/strict');
const p = require('../../lib/graphql/pagination');

const pageDescriptor = p.validateDescriptor({ kind: 'page', rootField: 'orders', pageArg: 'page', sizeArg: 'size', contentField: 'content', defaults: { page: 0, size: 20 } });
const cursorDescriptor = p.validateDescriptor({ kind: 'cursor', rootField: 'items', afterArg: 'after', firstArg: 'first', itemsField: 'edges' });

/** A fixture service with `total` rows, paged by page/size; records every request. */
function pagedServer(total, { size = 20, withTotalPages = true } = {}) {
  const calls = [];
  const respond = (text) => {
    const payload = JSON.parse(text);
    calls.push(payload);
    const page = Number.isInteger(payload.variables.page) ? payload.variables.page : 0;
    const rows = Array.from({ length: total }, (_v, i) => ({ id: `r${i}` })).slice(page * size, page * size + size);
    const root = { content: rows, totalElements: total };
    if (withTotalPages) root.totalPages = Math.ceil(total / size);
    return { status: 200, headers: {}, body: JSON.stringify({ data: { orders: root } }) };
  };
  return { calls, respond };
}

async function fetchAll(server, descriptor, variables = { size: 20 }, opts = {}) {
  const payload = { query: 'query Orders($page: Int, $size: Int) { orders(page: $page, size: $size) { content { id } totalPages } }', variables, operationName: 'Orders' };
  const first = server.respond(JSON.stringify(payload));
  return p.collectPages({ descriptor, firstResponse: first, payload, sendPage: async (text) => server.respond(text), ...opts });
}

test('descriptors are validated; bad names and kinds are refused', () => {
  assert.equal(p.validateDescriptor(null), null);
  assert.equal(p.validateDescriptor({ kind: 'page', rootField: 'a b', pageArg: 'page', contentField: 'c' }), null);
  assert.equal(p.validateDescriptor({ kind: 'cursor', rootField: 'a', afterArg: 'after', itemsField: 'other' }), null);
  assert.equal(p.validateDescriptor({ kind: 'weird', rootField: 'a' }), null);
  assert.equal(pageDescriptor.defaults.size, 20);
});

test('page stitching: 45 rows over 3 pages become one body', async () => {
  const server = pagedServer(45);
  const out = await fetchAll(server, pageDescriptor);
  assert.equal(out.pages, 3);
  assert.equal(out.stoppedBecause, 'done');
  assert.deepEqual(server.calls.map((c) => c.variables.page ?? 0), [0, 1, 2]);
  const body = JSON.parse(out.response.body);
  assert.equal(body.data.orders.content.length, 45);
  assert.equal(body.data.orders.content[44].id, 'r44');
  assert.equal(body.data.orders.totalElements, 45);
});

test('without totalPages the loop stops on a short page', async () => {
  const out = await fetchAll(pagedServer(45, { withTotalPages: false }), pageDescriptor);
  assert.equal(out.pages, 3);
  assert.equal(out.stoppedBecause, 'done');
});

test('a single page needs no extra request', async () => {
  const server = pagedServer(5);
  const out = await fetchAll(server, pageDescriptor);
  assert.equal(out.pages, 1);
  assert.equal(server.calls.length, 1);
});

test('the cap is 20 pages even when the server has more, and a larger request is clamped', async () => {
  const server = pagedServer(1000, { size: 10 });
  const out = await fetchAll(server, p.validateDescriptor({ ...pageDescriptor, defaults: { page: 0, size: 10 } }), { size: 10 }, { maxPages: 500 });
  assert.equal(out.pages, 20);
  assert.equal(out.stoppedBecause, 'cap');
  assert.equal(JSON.parse(out.response.body).data.orders.content.length, 200);
  assert.equal(server.calls.length, 20); // the first page plus 19 more, never a 21st
});

test('cancel stops before the next page and keeps what was fetched', async () => {
  const server = pagedServer(100, { size: 10 });
  let cancelled = false;
  const payload = { query: 'q', variables: { size: 10 }, operationName: 'Orders' };
  const first = server.respond(JSON.stringify(payload));
  const out = await p.collectPages({
    descriptor: p.validateDescriptor({ ...pageDescriptor, defaults: { page: 0, size: 10 } }), firstResponse: first, payload,
    sendPage: async (text) => { const r = server.respond(text); if (server.calls.length === 3) cancelled = true; return r; },
    isCancelled: () => cancelled,
  });
  assert.equal(out.stoppedBecause, 'cancelled');
  assert.equal(out.pages, 3);
  assert.equal(JSON.parse(out.response.body).data.orders.content.length, 30);
});

test('an error on a later page stops the loop and the merged body keeps the earlier rows', async () => {
  const server = pagedServer(100, { size: 10 });
  const payload = { query: 'q', variables: { size: 10 } };
  const first = server.respond(JSON.stringify(payload));
  let n = 0;
  const out = await p.collectPages({
    descriptor: p.validateDescriptor({ ...pageDescriptor, defaults: { page: 0, size: 10 } }), firstResponse: first, payload,
    sendPage: async (text) => { n += 1; return n === 2 ? { status: 500, headers: {}, body: '{"errors":[{"message":"boom"}]}' } : server.respond(text); },
  });
  assert.equal(out.stoppedBecause, 'error');
  assert.equal(out.response.status, 500);
  assert.equal(JSON.parse(out.response.body).errors[0].message, 'boom');
});

test('a thrown network error carries the partial result', async () => {
  const server = pagedServer(100, { size: 10 });
  const payload = { query: 'q', variables: { size: 10 } };
  const first = server.respond(JSON.stringify(payload));
  await assert.rejects(p.collectPages({
    descriptor: p.validateDescriptor({ ...pageDescriptor, defaults: { page: 0, size: 10 } }), firstResponse: first, payload,
    sendPage: async () => { throw new Error('socket hang up'); },
  }), (error) => error.message === 'socket hang up' && error.partial.pages === 1);
});

function cursorServer(rows, size = 2) {
  const calls = [];
  return {
    calls,
    respond(text) {
      const payload = JSON.parse(text);
      calls.push(payload);
      const start = payload.variables.after ? Number(payload.variables.after.replace('c', '')) + 1 : 0;
      const slice = rows.slice(start, start + size);
      const end = start + slice.length;
      return { status: 200, headers: {}, body: JSON.stringify({ data: { items: { edges: slice.map((id, i) => ({ cursor: `c${start + i}`, node: { id } })), pageInfo: { hasNextPage: end < rows.length, endCursor: `c${end - 1}` } } } }) };
    },
  };
}

test('cursor paging follows endCursor until hasNextPage is false', async () => {
  const server = cursorServer(['a', 'b', 'c', 'd', 'e']);
  const payload = { query: 'q', variables: { first: 2 } };
  const first = server.respond(JSON.stringify(payload));
  const out = await p.collectPages({ descriptor: cursorDescriptor, firstResponse: first, payload, sendPage: async (t) => server.respond(t) });
  assert.equal(out.pages, 3);
  assert.equal(out.stoppedBecause, 'done');
  assert.deepEqual(JSON.parse(out.response.body).data.items.edges.map((e) => e.node.id), ['a', 'b', 'c', 'd', 'e']);
  assert.deepEqual(server.calls.map((c) => c.variables.after), [undefined, 'c1', 'c3']);
});

test('cursor paging without pageInfo in the selection stops and says why', () => {
  const next = p.nextVariables(cursorDescriptor, {}, { data: { items: { edges: [{ node: { id: 'a' } }] } } });
  assert.deepEqual(next, { done: true, reason: 'no-page-info' });
});

test('a repeating cursor does not loop forever', () => {
  const next = p.nextVariables(cursorDescriptor, { after: 'c9' }, { data: { items: { edges: [], pageInfo: { hasNextPage: true, endCursor: 'c9' } } } });
  assert.equal(next.reason, 'stuck');
});

test('a response with errors and no data stops with error', async () => {
  const payload = { query: 'q', variables: {} };
  const out = await p.collectPages({ descriptor: pageDescriptor, firstResponse: { status: 200, headers: {}, body: '{"data":null,"errors":[{"message":"nope"}]}' }, payload, sendPage: async () => { throw new Error('should not be called'); } });
  assert.equal(out.stoppedBecause, 'error');
  assert.equal(out.pages, 1);
});
