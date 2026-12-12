import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Tabs } from './Tabs.tsx';
import { Toast } from './Toast.tsx';
import { Menu } from './Menu.tsx';

test('Tabs renders a tablist with linked tab and panel ids and one selected tab', () => {
  const html = renderToStaticMarkup(h(Tabs, {
    tabs: [{ id: 'a', label: 'Alpha', count: 2 }, { id: 'b', label: 'Beta' }], active: 'b', onSelect: () => undefined,
    label: 'Sections', idPrefix: 'lib', className: 'tabs',
  }));
  assert.match(html, /role="tablist" aria-label="Sections"/);
  assert.match(html, /id="lib-tab-a"[^>]*role="tab"[^>]*aria-selected="false"[^>]*aria-controls="lib-panel-a"/);
  assert.match(html, /id="lib-tab-b"[^>]*aria-selected="true"[^>]*class="selected"/);
  assert.match(html, /Alpha<span>2<\/span>/);
  assert.doesNotMatch(html, /Beta<span>/);
});

test('Toast uses role alert for errors and status otherwise, and has a labelled dismiss button', () => {
  const noop = () => undefined;
  const error = renderToStaticMarkup(h(Toast, { notice: { message: 'Broke', severity: 'error' }, closing: false, onPause: noop, onDismiss: noop }));
  const info = renderToStaticMarkup(h(Toast, { notice: { message: 'Fine', severity: 'success' }, closing: true, onPause: noop, onDismiss: noop }));
  assert.match(error, /role="alert"/);
  assert.match(info, /role="status"/);
  assert.match(info, /toast-closing/);
  assert.match(info, /aria-label="Dismiss notification"/);
});

test('Menu renders a details element with its class and children', () => {
  const html = renderToStaticMarkup(h(Menu, { className: 'm' }, h('summary', null, 'More')));
  assert.equal(html, '<details class="m"><summary>More</summary></details>');
});
