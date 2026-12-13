import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import fs from 'node:fs';
import path from 'node:path';
import { launchApp, type LaunchedApp } from './helpers/launchApp';

// S55: the accessibility pass. More screens and states than a11y.spec.ts: dark, every Settings page, the chat dock, the palette,
// a confirmation dialog, a keyboard walk that checks focus is always visible, reduced motion, and the run-result announcement.
// Serious and critical axe findings fail the test.
let launched: LaunchedApp;
const seedDone = (userData: string) => fs.writeFileSync(path.join(userData, 'doc-agent-settings.json'), JSON.stringify({ firstRunCompleted: true }));

test.beforeEach(async () => {
  launched = await launchApp({ size: { width: 1280, height: 800 }, seed: seedDone });
  await expect(launched.page.getByRole('heading', { level: 1 })).toBeVisible();
});
test.afterEach(async () => { await launched.close(); });

async function axe(page: Page, label: string) {
  // A dialog fades in; checking colours mid-fade reports a false contrast failure.
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined))));
  const results = await new AxeBuilder({ page }).setLegacyMode(true).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const serious = results.violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? ''));
  const lines = serious.map((v) => `${v.id}: ${v.help} (${v.nodes.length})\n${v.nodes.slice(0, 4).map((n) => `    ${n.target.join(' ')}`).join('\n')}`);
  expect(lines, `${label} accessibility`).toEqual([]);
}

test('dark theme: Home and Settings have no serious findings', async () => {
  await launched.page.emulateMedia({ colorScheme: 'dark' });
  await axe(launched.page, 'Home (dark)');
  await launched.page.getByRole('button', { name: 'Settings' }).first().click();
  await expect(launched.page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
  await axe(launched.page, 'Settings (dark)');
});

test('every Settings page has no serious findings', async () => {
  const page = launched.page;
  await page.getByRole('button', { name: 'Settings' }).first().click();
  const nav = page.locator('.settings-nav > button');
  await expect(nav.first()).toBeVisible();
  const count = await nav.count();
  expect(count).toBeGreaterThan(8);
  for (let i = 0; i < count; i += 1) {
    await nav.nth(i).click();
    await axe(page, `Settings page ${i + 1} of ${count}`);
  }
});

test('the chat dock, the command palette and a confirmation dialog have no serious findings', async () => {
  const page = launched.page;
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+j' : 'Control+j');
  await expect(page.getByRole('complementary', { name: 'Chat' })).toBeVisible();
  await axe(page, 'Chat dock');
  await page.emulateMedia({ colorScheme: 'dark' });
  await axe(page, 'Chat dock (dark)');
  await page.emulateMedia({ colorScheme: 'light' });
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /Open command palette/ }).click();
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await expect(palette).toBeVisible();
  // A combobox with a listbox: arrows move the active option, which the input announces through aria-activedescendant.
  const box = palette.getByRole('combobox');
  await expect(box).toBeFocused();
  await expect(box).toHaveAttribute('aria-controls', 'command-listbox');
  await page.keyboard.press('ArrowDown');
  await expect(palette.getByRole('option').nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(box).toHaveAttribute('aria-activedescendant', 'command-option-1');
  await axe(page, 'Command palette');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Settings' }).first().click();
  await page.locator('.settings-nav > button').filter({ has: page.locator('strong', { hasText: /^Data$/ }) }).click();
  const reset = page.locator('[data-setting-id="data.reset"]:not([disabled])').first();
  if (await reset.count()) {
    await reset.click();
    await expect(page.getByRole('dialog', { name: 'Reset to defaults?' })).toBeVisible();
    await axe(page, 'Confirmation dialog');
  }
});

/** Presses Tab through a screen and returns every focused control that shows no focus indicator. */
async function tabWalk(page: Page, steps: number): Promise<string[]> {
  const missing: string[] = [];
  for (let i = 0; i < steps; i += 1) {
    await page.keyboard.press('Tab');
    const info = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return null;
      const shows = (node: Element | null, depth: number): boolean => {
        for (let d = 0; node && d <= depth; d += 1, node = node.parentElement) {
          const s = getComputedStyle(node);
          const outline = s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 1.5;
          if (outline || (s.boxShadow && s.boxShadow !== 'none')) return true;
        }
        return false;
      };
      const rect = el.getBoundingClientRect();
      const hidden = rect.width === 0 || rect.height === 0 || getComputedStyle(el).visibility === 'hidden';
      const label = `${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? `.${el.className.split(' ')[0]}` : ''} "${(el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 30)}"`;
      return { label, shows: shows(el, 3), hidden };
    });
    if (info && !info.hidden && !info.shows) missing.push(info.label);
  }
  return missing;
}

test('keyboard walk: every control reached with Tab shows where focus is (Home, Settings)', async () => {
  const page = launched.page;
  expect(await tabWalk(page, 30), 'Home').toEqual([]);
  await page.getByRole('button', { name: 'Settings' }).first().click();
  await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
  expect(await tabWalk(page, 40), 'Settings').toEqual([]);
});

test('reduced motion: transitions and animations are effectively off', async () => {
  const page = launched.page;
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const longest = await page.evaluate(() => {
    let worst = 0;
    for (const el of Array.from(document.querySelectorAll('*')).slice(0, 600)) {
      const s = getComputedStyle(el);
      for (const value of [s.transitionDuration, s.animationDuration]) for (const part of value.split(',')) {
        const t = part.trim();
        const seconds = t.endsWith('ms') ? parseFloat(t) / 1000 : parseFloat(t);
        if (Number.isFinite(seconds)) worst = Math.max(worst, seconds);
      }
    }
    return worst;
  });
  expect(longest).toBeLessThan(0.01);
});

test('a finished request is announced with its outcome and timing, and nothing from the response', async () => {
  const page = launched.page;
  await page.getByRole('button', { name: 'Open the sample (30 s)' }).click();
  await expect(page.locator('.operation-row').first()).toBeVisible();
  await page.locator('.operation-row', { hasText: '/health' }).first().click();
  await page.getByRole('button', { name: /^Send/ }).click();
  const live = page.getByTestId('run-announcement');
  await expect(live).toHaveText(/^Request succeeded, status 200 in \d+ milliseconds\.$/);
  await expect(live).toHaveAttribute('aria-live', 'polite');
});
