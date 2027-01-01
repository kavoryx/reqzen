import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_MAX_TABS, MAX_TABS, MAX_TABS_LIMIT, MIN_TABS_LIMIT, activate, closeTabs, moveTabBefore, operationTabTitle, tabLimit, tabsToClose, closeOthers, closeTab, dirtyCount, draftsEqual, emptyTabs, fromSession, markClean, moveTab, openTab, retitle, setDraft, tabTitle, toSession, type TabDraft } from './tabs.ts';

const draft = (id = '7'): TabDraft => ({ environmentId: 'dev', values: { id }, document: '', headers: '', body: null, useAccessToken: false, acceptIncomplete: false });
const open = (state = emptyTabs, op = 'a') => openTab(state, { workspaceId: 'ws', operationId: op, title: op }, `tab-${op}`);

test('opening the same request again just brings its tab forward', () => {
  let s = open().state;
  s = open(s, 'b').state;
  assert.equal(s.activeId, 'tab-b');
  const again = open(s, 'a');
  assert.equal(again.state.tabs.length, 2);
  assert.equal(again.state.activeId, 'tab-a');
});

test('closing the active tab selects the next, or the previous when it was last, or none', () => {
  let s = open().state;
  for (const op of ['b', 'c']) s = open(s, op).state;
  s = activate(s, 'tab-b');
  s = closeTab(s, 'tab-b');
  assert.equal(s.activeId, 'tab-c');
  s = closeTab(s, 'tab-c');
  assert.equal(s.activeId, 'tab-a');
  s = closeTab(closeTab(s, 'nope'), 'tab-a');
  assert.deepEqual(s, emptyTabs);
});

test('at the limit the oldest tab without edits is replaced, and with edits everywhere the open is refused', () => {
  let s = emptyTabs;
  for (let i = 0; i < MAX_TABS; i += 1) s = open(s, `op${i}`).state;
  const replaced = open(s, 'extra');
  assert.equal(replaced.state.tabs.length, MAX_TABS);
  assert.ok(!replaced.state.tabs.some((t) => t.id === 'tab-op0'));
  for (const t of s.tabs) s = setDraft(s, t.id, draft(), true);
  const refused = open(s, 'extra2');
  assert.equal(refused.refused, true);
  assert.equal(refused.state, s);
});

test('drafts mark a tab dirty, markClean keeps the draft, and unknown ids change nothing', () => {
  let s = open().state;
  s = setDraft(s, 'tab-a', draft(), true);
  assert.equal(dirtyCount(s), 1);
  s = markClean(s, 'tab-a');
  assert.equal(dirtyCount(s), 0);
  assert.equal(s.tabs[0].draft?.values.id, '7');
  assert.equal(setDraft(s, 'nope', draft(), true), s);
  assert.equal(activate(s, 'nope'), s);
});

test('tabs move, retitle and close-others', () => {
  let s = open().state;
  for (const op of ['b', 'c']) s = open(s, op).state;
  s = moveTab(s, 'tab-c', 0);
  assert.deepEqual(s.tabs.map((t) => t.id), ['tab-c', 'tab-a', 'tab-b']);
  assert.equal(moveTab(s, 'tab-c', 99).tabs[2].id, 'tab-c');
  assert.equal(retitle(s, 'tab-a', 'Renamed').tabs[1].title, 'Renamed');
  assert.deepEqual(closeOthers(s, 'tab-a').tabs.map((t) => t.id), ['tab-a']);
});

test('titles are short and fall back to method and path', () => {
  assert.equal(tabTitle('', 'GET', '/orders'), 'GET /orders');
  assert.equal(tabTitle('x'.repeat(60), 'GET', '/a').length, 40);
});

test('a session round trips and bad input is repaired, not trusted', () => {
  let s = open().state;
  s = setDraft(open(s, 'b').state, 'tab-b', draft('9'), true);
  const back = fromSession(JSON.parse(JSON.stringify(toSession(s))));
  assert.deepEqual(back, s);
  const repaired = fromSession({ activeId: 'zzz', tabs: [{ id: 'x', operationId: 'o', dirty: true }, { id: 'x', operationId: 'o2' }, null, { id: '' }] });
  assert.equal(repaired.tabs.length, 1);
  assert.equal(repaired.tabs[0].dirty, false);
  assert.equal(repaired.activeId, 'x');
  assert.deepEqual(fromSession(undefined), emptyTabs);
});

test('draftsEqual compares by content', () => {
  assert.equal(draftsEqual(draft(), draft()), true);
  assert.equal(draftsEqual(draft('1'), draft('2')), false);
  assert.equal(draftsEqual(null, draft()), false);
  assert.equal(draftsEqual(null, null), true);
});

test('the default limit is 20, a chosen limit between 2 and 50 is used, and anything else falls back to the default', () => {
  assert.equal(DEFAULT_MAX_TABS, 20);
  assert.equal(MAX_TABS, 20);
  assert.equal(tabLimit(5), 5);
  assert.equal(tabLimit(MIN_TABS_LIMIT), 2);
  assert.equal(tabLimit(MAX_TABS_LIMIT), 50);
  for (const bad of [1, 51, 7.5, '9', null, undefined, NaN]) assert.equal(tabLimit(bad), 20);
});

test('opening past a chosen limit replaces the oldest clean tab; a higher limit holds more tabs', () => {
  let s = emptyTabs;
  for (let i = 0; i < 5; i += 1) s = openTab(s, { workspaceId: 'ws', operationId: `op${i}`, title: `op${i}` }, `tab-op${i}`, 5).state;
  assert.equal(s.tabs.length, 5);
  const replaced = openTab(s, { workspaceId: 'ws', operationId: 'extra', title: 'extra' }, 'tab-extra', 5);
  assert.equal(replaced.state.tabs.length, 5);
  assert.ok(!replaced.state.tabs.some((t) => t.id === 'tab-op0'));
  const roomy = openTab(s, { workspaceId: 'ws', operationId: 'extra', title: 'extra' }, 'tab-extra', 6);
  assert.equal(roomy.state.tabs.length, 6);
  for (const t of s.tabs) s = setDraft(s, t.id, draft(), true);
  assert.equal(openTab(s, { workspaceId: 'ws', operationId: 'x', title: 'x' }, 'tab-x', 5).refused, true);
});

test('restoring a session keeps every saved tab, so a lower limit never drops unsent edits', () => {
  const tabs = Array.from({ length: 30 }, (_v, i) => ({ id: `t${i}`, workspaceId: 'ws', operationId: `o${i}`, title: `T${i}`, dirty: false, draft: null }));
  assert.equal(fromSession({ activeId: 't3', tabs }).tabs.length, 30);
  assert.equal(fromSession({ activeId: 't3', tabs: [...tabs, ...tabs.map((t) => ({ ...t, id: `${t.id}b` }))] }).tabs.length, MAX_TABS_LIMIT);
});

test('a tab takes the place of another tab when it is dragged onto it', () => {
  let s = open().state;
  for (const op of ['b', 'c', 'd']) s = open(s, op).state;
  assert.deepEqual(moveTabBefore(s, 'tab-a', 'tab-c').tabs.map((t) => t.id), ['tab-b', 'tab-c', 'tab-a', 'tab-d']);
  assert.deepEqual(moveTabBefore(s, 'tab-d', 'tab-a').tabs.map((t) => t.id), ['tab-d', 'tab-a', 'tab-b', 'tab-c']);
  assert.equal(moveTabBefore(s, 'tab-a', 'nope'), s);
  assert.equal(moveTabBefore(s, 'tab-a', 'tab-a'), s);
});

test('bulk close picks the right tabs and keeps a sensible active tab', () => {
  let s = open().state;
  for (const op of ['b', 'c', 'd']) s = open(s, op).state;
  s = setDraft(s, 'tab-b', draft(), true);
  s = activate(s, 'tab-c');
  assert.deepEqual(tabsToClose(s, 'all').map((t) => t.id), ['tab-a', 'tab-b', 'tab-c', 'tab-d']);
  assert.deepEqual(tabsToClose(s, 'others', 'tab-c').map((t) => t.id), ['tab-a', 'tab-b', 'tab-d']);
  assert.deepEqual(tabsToClose(s, 'clean').map((t) => t.id), ['tab-a', 'tab-c', 'tab-d']);
  assert.deepEqual(closeTabs(s, ['tab-a', 'tab-d']).tabs.map((t) => t.id), ['tab-b', 'tab-c']);
  assert.equal(closeTabs(s, ['tab-a']).activeId, 'tab-c');
  // The active tab goes: the next remaining tab (else the previous) becomes active.
  assert.equal(closeTabs(s, ['tab-c']).activeId, 'tab-d');
  assert.equal(closeTabs(s, ['tab-c', 'tab-d']).activeId, 'tab-b');
  assert.deepEqual(closeTabs(s, ['tab-a', 'tab-b', 'tab-c', 'tab-d']), emptyTabs);
  assert.equal(closeTabs(s, ['nope']), s);
});

test('a GraphQL tab is named by its type and field; other requests keep their own name', () => {
  const gql = { summary: 'Handler for the orders query that returns ...', httpMethod: 'POST', pathTemplate: '/graphql', protocol: 'graphql', operationType: 'mutation', graphql: { field: 'addOrder' } };
  assert.equal(operationTabTitle(gql), 'mutation addOrder');
  assert.equal(operationTabTitle({ ...gql, operationType: undefined, graphql: { field: 'orders' } }), 'query orders');
  assert.equal(operationTabTitle({ summary: 'List items', httpMethod: 'GET', pathTemplate: '/items' }), 'List items');
  assert.equal(operationTabTitle({ httpMethod: 'GET', pathTemplate: '/items' }), 'GET /items');
  assert.ok(operationTabTitle({ ...gql, graphql: { field: 'x'.repeat(100) } }).length <= 60);
});

test('reopening a request renames its tab to the current title', () => {
  let s = openTab(emptyTabs, { workspaceId: 'ws', operationId: 'g1', title: 'Handler f…' }, 'tab-g1').state;
  s = openTab(s, { workspaceId: 'ws', operationId: 'g1', title: 'query orders' }, 'tab-new').state;
  assert.equal(s.tabs.length, 1);
  assert.equal(s.tabs[0].title, 'query orders');
  assert.equal(s.activeId, 'tab-g1');
});
