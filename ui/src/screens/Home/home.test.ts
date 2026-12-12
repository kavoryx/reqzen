import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AskBar, actionFor } from './AskBar.tsx';
import { emptyInput, folderInput, readDropped } from './readDropped.ts';
import { askStrings, kindCopy } from './strings.ts';
import { KINDS, LIMITS } from '../../ingest.mjs';

const noop = () => undefined;
const render = (text: string, over: Partial<{ chatAvailable: boolean; busy: boolean; name: string; note: 'binary' | 'too-large' | 'folder' }> = {}) => renderToStaticMarkup(h(AskBar, {
  value: { text, name: over.name || '', size: text.length, note: over.note }, onChange: noop, onAction: noop, onFiles: noop, chatAvailable: over.chatAvailable ?? true, busy: over.busy ?? false,
}));

test('the ask bar has a label, a hint tied to the box, a polite status area and a keyboard path to choose a file', () => {
  const html = render('');
  assert.match(html, /<label[^>]*for="[^"]+-input"[^>]*>Ask Reqzen, or paste anything<\/label>/);
  assert.match(html, /aria-describedby="[^"]+-hint [^"]+-result"/);
  assert.match(html, /role="status"[^>]*aria-live="polite"|aria-live="polite"[^>]*role="status"/);
  assert.match(html, /Choose a file…/);
  assert.doesNotMatch(html, /ask-card/);
});

test('a question shows an Ask Reqzen button, which is off when chat is off', () => {
  assert.match(render('list the orders for customer 15'), /Ask Reqzen<\/button>/);
  const off = render('list the orders', { chatAvailable: false });
  assert.match(off, /Chat is turned off/);
  assert.match(off, /<button[^>]*disabled=""[^>]*>Ask Reqzen/);
});

test('a curl command is detected and its secrets are masked in the preview', () => {
  const authorization = ['Authorization:', 'Bearer', 'home-preview-secret'].join(' ');
  const command = ['curl -X POST https://a.example/x -H', `"${authorization}"`, `-d '{"a":1}'`].join(' ');
  const html = render(command);
  assert.match(html, /curl command/);
  assert.match(html, /Open in request editor/);
  const card = html.slice(html.indexOf('ask-card'));
  assert.doesNotMatch(card, /home-preview-secret/);
});

test('a Git address offers Scan from GitHub; a bare owner/name asks "Did you mean" and waits for a choice', () => {
  assert.match(render('https://github.com/acme/shop'), /Scan from GitHub/);
  const ambiguous = render('acme/shop');
  assert.match(ambiguous, /Did you mean…/);
  assert.match(ambiguous, /type="radio"/);
  assert.match(ambiguous, /Pick one of the options to go on/);
  assert.match(ambiguous, /<button[^>]*disabled=""[^>]*>Scan from GitHub/);
});

test('files that cannot be imported yet say so and the button is off', () => {
  const html = render(JSON.stringify({ openapi: '3.0.0', paths: {} }), { name: 'shop.json' });
  assert.match(html, /OpenAPI/);
  assert.match(html, /Importing this kind of file is not available yet/);
  assert.match(html, /<button[^>]*disabled=""[^>]*>Import OpenAPI file/);
});

test('binary, too-large and folder drops get a plain explanation', () => {
  assert.match(render('', { name: 'a.png', note: 'binary' }), /binary file/);
  assert.match(render('', { name: 'big.json', note: 'too-large' }), /too large/);
  const folder = render('', { name: 'shop-service', note: 'folder' });
  assert.match(folder, /Project folder/);
  assert.match(folder, /A folder was dropped/);
});

test('page content is rendered as text, never as HTML', () => {
  const html = render('<img src=x onerror=alert(1)> list things');
  assert.doesNotMatch(html, /<img/);
});

test('the screen states that nothing is sent anywhere and never imports the API client', async () => {
  assert.match(render('curl https://a.example/x'), /Nothing was sent anywhere/);
  const fs = await import('node:fs');
  for (const file of ['AskBar.tsx', 'DropOverlay.tsx', 'readDropped.ts', 'strings.ts']) {
    const source = fs.readFileSync(`${process.cwd()}/ui/src/screens/Home/${file}`, 'utf8');
    assert.doesNotMatch(source, /api\/client|fetch\(|XMLHttpRequest|WebSocket|sendBeacon|window\.api|desktop\./, file);
  }
});

test('actions: only the safe kinds have one, and a bare owner/name becomes a GitHub address', () => {
  const input = (text: string) => ({ text, name: '', size: text.length });
  assert.deepEqual(actionFor('text', input('hello'), true), { type: 'chat', text: 'hello' });
  assert.equal(actionFor('text', input('hello'), false), null);
  assert.equal(actionFor('text', input('  '), true), null);
  assert.deepEqual(actionFor('curl', input('curl https://a'), true), { type: 'curl', text: 'curl https://a' });
  assert.deepEqual(actionFor('repo-url', input('acme/shop'), true), { type: 'github', url: 'https://github.com/acme/shop' });
  assert.deepEqual(actionFor('project-folder', input('/x'), true), { type: 'local-scan' });
  for (const kind of ['openapi', 'graphql-sdl', 'postman', 'insomnia', 'bruno', 'har'] as const) assert.equal(actionFor(kind, input('x'), true), null);
});

test('every kind has copy, and unavailable kinds say why', () => {
  for (const kind of KINDS) assert.ok(kindCopy[kind].label);
  for (const kind of KINDS) if (!kindCopy[kind].available) assert.equal(kindCopy[kind].note, askStrings.importLater);
});

test('readDropped reads small text, refuses binary and oversized files, and caps the name', async () => {
  const text = await readDropped(new File(['{"openapi":"3.0.0"}'], 'x.json'));
  assert.equal(text.text, '{"openapi":"3.0.0"}');
  assert.equal(text.note, undefined);
  const bin = await readDropped(new File([new Uint8Array([137, 80, 78, 71, 0, 0, 1])], 'a.png'));
  assert.equal(bin.note, 'binary');
  assert.equal(bin.text, '');
  const big = { name: 'big.bin', size: LIMITS.maxBytes + 1, slice: () => { throw new Error('must not read'); } } as unknown as File;
  assert.equal((await readDropped(big)).note, 'too-large');
  assert.equal((await readDropped(new File(['x'], 'n'.repeat(1000)))).name.length, 260);
  assert.deepEqual(emptyInput, { text: '', name: '', size: 0 });
  assert.equal(folderInput('shop').note, 'folder');
});

// --- Sample workspace (step S41) ---------------------------------------------------------------------------------------------------
import { SampleCard } from './SampleCard.tsx';
import { SampleTour } from './SampleTour.tsx';
import { applyTourEvent, dismissTour, emptyTour, isComplete, nextStep, parseTour, TOUR_STEPS } from './tour.ts';
import { SAMPLE_NAME, sampleStrings, tourSteps } from './strings.ts';

test('the sample name in the app matches the one in the main process', async () => {
  const fs = await import('node:fs');
  const source = fs.readFileSync(`${process.cwd()}/lib/sample/manager.js`, 'utf8');
  assert.equal(/SAMPLE_NAME = '([^']+)'/.exec(source)?.[1], SAMPLE_NAME);
});

test('the Home strip offers the sample, and a present sample can be continued or removed', () => {
  const fresh = renderToStaticMarkup(h(SampleCard, { present: false, busy: false, onStart: noop, onRemove: noop }));
  assert.match(fresh, /Open the sample \(30 s\)/);
  assert.doesNotMatch(fresh, /Remove sample/);
  assert.match(fresh, /aria-labelledby="sample-strip-title"/);
  const present = renderToStaticMarkup(h(SampleCard, { present: true, busy: false, onStart: noop, onRemove: noop }));
  assert.match(present, /Continue with the sample/);
  assert.match(present, /Remove sample/);
  assert.match(renderToStaticMarkup(h(SampleCard, { present: true, busy: true, onStart: noop, onRemove: noop })), /disabled=""/);
});

test('the tour: each step is completed only by its own real event, in any order, and never undone', () => {
  let state = emptyTour;
  assert.equal(nextStep(state), 'browse');
  state = applyTourEvent(state, { type: 'send', status: 500 });
  state = applyTourEvent(state, { type: 'send', status: 404 });
  assert.deepEqual(state.done, []);
  state = applyTourEvent(state, { type: 'environment', environmentId: 'sample-local' });
  assert.deepEqual(state.done, []);
  state = applyTourEvent(state, { type: 'send', status: 201 });
  assert.deepEqual(state.done, ['send']);
  assert.equal(nextStep(state), 'browse');
  state = applyTourEvent(state, { type: 'environment', environmentId: 'sample-staging' });
  state = applyTourEvent(state, { type: 'browse' });
  state = applyTourEvent(state, { type: 'browse' });
  assert.deepEqual(state.done, ['browse', 'send', 'environment']);
  assert.equal(isComplete(state), false);
  state = applyTourEvent(applyTourEvent(state, { type: 'ask' }), { type: 'save' });
  assert.deepEqual(state.done, [...TOUR_STEPS]);
  assert.equal(nextStep(state), null);
  assert.equal(isComplete(state), true);
  assert.equal(applyTourEvent(state, { type: 'send', status: 500 }), state);
});

test('tour events that cannot count change nothing, and stored progress is validated', () => {
  assert.equal(applyTourEvent(emptyTour, { type: 'send', status: 2.5 }), emptyTour);
  assert.equal(applyTourEvent(emptyTour, { type: 'send', status: Number.NaN }), emptyTour);
  assert.equal(applyTourEvent(emptyTour, { type: 'bogus' } as never), emptyTour);
  assert.deepEqual(parseTour({ done: ['ask', 'hack', 'browse'], dismissed: true }), { done: ['browse', 'ask'], dismissed: true });
  assert.deepEqual(parseTour('x'), emptyTour);
  assert.deepEqual(parseTour({ done: 'browse' }), emptyTour);
  assert.equal(dismissTour(emptyTour).dismissed, true);
});

test('the tour panel lists five steps, marks the current one, announces the hint politely, and can be hidden', () => {
  const html = renderToStaticMarkup(h(SampleTour, { state: { done: ['browse'], dismissed: false }, onShow: noop, onHide: noop, onReopen: noop, onRemove: noop }));
  assert.match(html, /aria-label="Sample tour"/);
  assert.match(html, /1 of 5/);
  assert.equal((html.match(/<li/g) || []).length, 5);
  assert.match(html, /aria-current="step"/);
  assert.match(html, /role="status"[^>]*aria-live="polite"|aria-live="polite"[^>]*role="status"/);
  assert.match(html, new RegExp(tourSteps.send.hint));
  assert.match(html, /Hide tour/);
  assert.match(html, /Remove sample/);
  const hidden = renderToStaticMarkup(h(SampleTour, { state: { done: [], dismissed: true }, onShow: noop, onHide: noop, onReopen: noop, onRemove: noop }));
  assert.match(hidden, /Show tour/);
  assert.doesNotMatch(hidden, /<ol/);
  const finished = renderToStaticMarkup(h(SampleTour, { state: { done: [...TOUR_STEPS], dismissed: false }, onShow: noop, onHide: noop, onReopen: noop, onRemove: noop }));
  assert.match(finished, new RegExp(sampleStrings.tourDone));
});

// --- Discovered projects, checklist and returning dashboard (step S42) -------------------------------------------------------------
import { Checklist } from './Checklist.tsx';
import { DiscoveredCards } from './DiscoveredProjects.tsx';
import type { Candidate, CardState } from './DiscoveredProjects.tsx';
import { ReturningDashboard } from './ReturningDashboard.tsx';
import { applyChecklistEvent, checklistComplete, checklistVisible, CHECKLIST_TASKS, counterEvent, dismissChecklist, emptyChecklist, parseChecklist } from './checklist.ts';

test('checklist: each task is completed only by its own real event, in any order, and never undone', () => {
  let state = emptyChecklist;
  state = applyChecklistEvent(state, { type: 'browse' });
  state = applyChecklistEvent(state, { type: 'send', status: 500 });
  state = applyChecklistEvent(state, { type: 'environment', environmentId: '' });
  assert.deepEqual(state.done, []);
  state = applyChecklistEvent(state, { type: 'send', status: 204 });
  state = applyChecklistEvent(state, { type: 'scan' });
  state = applyChecklistEvent(state, { type: 'scan' });
  assert.deepEqual(state.done, ['scan', 'call']);
  state = applyChecklistEvent(state, { type: 'environment', environmentId: 'dev' });
  state = applyChecklistEvent(applyChecklistEvent(state, { type: 'save' }), { type: 'ask' });
  assert.deepEqual(state.done, [...CHECKLIST_TASKS]);
  assert.equal(checklistComplete(state), true);
  assert.equal(checklistVisible(state), false);
});

test('checklist: visible until done or dismissed, and stored progress is validated', () => {
  assert.equal(checklistVisible(emptyChecklist), true);
  assert.equal(checklistVisible(dismissChecklist(emptyChecklist)), false);
  assert.deepEqual(parseChecklist({ done: ['ask', 'nope', 'scan'], dismissed: true }), { done: ['scan', 'ask'], dismissed: true });
  assert.deepEqual(parseChecklist(null), emptyChecklist);
  assert.equal(counterEvent({ type: 'send', status: 200 }), 'call');
  assert.equal(counterEvent({ type: 'send', status: 404 }), null);
  assert.equal(counterEvent({ type: 'browse' }), null);
});

test('checklist card: a labelled section with a progress bar, five tasks and a Dismiss button', () => {
  const html = renderToStaticMarkup(h(Checklist, { state: { done: ['scan'], dismissed: false }, onDismiss: noop }));
  assert.match(html, /aria-labelledby="checklist-title"/);
  assert.match(html, /1 of 5 done/);
  assert.match(html, /<progress[^>]*max="5"[^>]*value="1"/);
  assert.equal((html.match(/<li/g) || []).length, 5);
  assert.match(html, /Dismiss/);
});

const item = (name: string): Candidate => ({ name, path: `/home/dev/code/${name}`, manifest: 'pom.xml', rootName: 'code' });

test('discovered cards: names first, counts when known, a Count button when not, a Scan button only once counted, and a way to hide', () => {
  const items = [item('shop-service'), item('web-gateway'), item('empty-one'), item('broken')];
  const states: Record<string, CardState> = {
    [items[0].path]: { phase: 'counted', operations: 42, frameworks: ['Spring MVC'], projects: [] },
    [items[2].path]: { phase: 'empty' },
    [items[3].path]: { phase: 'failed' },
  };
  const html = renderToStaticMarkup(h(DiscoveredCards, { items, states, busy: false, onCount: noop, onScan: noop, onHide: noop }));
  assert.match(html, /Found on this computer/);
  assert.match(html, /shop-service/);
  assert.match(html, /42 APIs/);
  assert.match(html, /Spring MVC/);
  assert.match(html, /aria-label="Scan shop-service"/);
  assert.match(html, /aria-label="Count APIs in web-gateway"/);
  assert.doesNotMatch(html, /empty-one|broken/);
  assert.match(html, /Hide/);
  assert.match(html, /Only folder names/);
  assert.equal(renderToStaticMarkup(h(DiscoveredCards, { items: [item('x')], states: { [item('x').path]: { phase: 'empty' } }, busy: false, onCount: noop, onScan: noop, onHide: noop })), '');
  assert.equal(renderToStaticMarkup(h(DiscoveredCards, { items: [], states: {}, busy: false, onCount: noop, onScan: noop, onHide: noop })), '');
});

test('discovered cards: a card that is counting says so politely, and the scan button is off while busy', () => {
  const a = item('svc');
  const counting = renderToStaticMarkup(h(DiscoveredCards, { items: [a], states: { [a.path]: { phase: 'counting' } }, busy: false, onCount: noop, onScan: noop, onHide: noop }));
  assert.match(counting, /role="status"[^>]*>Counting APIs…/);
  const busy = renderToStaticMarkup(h(DiscoveredCards, { items: [a], states: { [a.path]: { phase: 'counted', operations: 1, frameworks: [], projects: [] } }, busy: true, onCount: noop, onScan: noop, onHide: noop }));
  assert.match(busy, /1 API</);
  assert.match(busy, /<button[^>]*disabled=""[^>]*aria-label="Scan svc"|<button[^>]*aria-label="Scan svc"[^>]*disabled=""/);
});

test('returning dashboard: flows, chats and shortcuts with honest empty states; alerts only when there are some', () => {
  const empty = renderToStaticMarkup(h(ReturningDashboard, { chats: [], flows: [], chatAvailable: true, onOpenChat: noop, shortcuts: [{ keys: '⌘ K', label: 'Command palette' }] }));
  assert.match(empty, /No saved flows yet/);
  assert.match(empty, /No chats yet/);
  assert.match(empty, /Command palette/);
  assert.doesNotMatch(empty, /Alerts/);
  const full = renderToStaticMarkup(h(ReturningDashboard, { chats: [{ sessionId: 'a', title: '<b>list orders</b>' }], flows: [{ id: 'f', name: 'Cancel one order', steps: 2 }], alerts: [{ id: 'x', text: 'Drift found' }], chatAvailable: true, onOpenChat: noop, shortcuts: [] }));
  assert.match(full, /Cancel one order/);
  assert.match(full, /2 steps/);
  assert.match(full, /&lt;b&gt;list orders/);
  assert.doesNotMatch(full, /<b>list orders/);
  assert.match(full, /aria-label="Alerts"/);
  const off = renderToStaticMarkup(h(ReturningDashboard, { chats: [], flows: [], chatAvailable: false, onOpenChat: noop, shortcuts: [{ keys: 'a', label: 'b' }] }));
  assert.doesNotMatch(off, /Saved chat flows|Recent chats/);
});

test('the new Home files make no network requests of their own', async () => {
  const fs = await import('node:fs');
  for (const file of ['DiscoveredProjects.tsx', 'ReturningDashboard.tsx', 'Checklist.tsx', 'checklist.ts', 'SampleCard.tsx', 'SampleTour.tsx', 'tour.ts']) {
    const source = fs.readFileSync(`${process.cwd()}/ui/src/screens/Home/${file}`, 'utf8');
    assert.doesNotMatch(source, /fetch\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource/, file);
  }
});
