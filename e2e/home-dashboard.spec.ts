import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchApp, type LaunchedApp } from './helpers/launchApp';
import { openOperation } from './helpers/journey';
import { SAMPLE_PROJECT } from './helpers/workspace';

// S42: discovered projects, the getting-started checklist, the returning-user dashboard and the opt-in activation counters.
let launched: LaunchedApp;
let discoveryHome = '';
const nonLoopback: string[] = [];

function seedHome(): string {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-e2e-home-'));
  fs.cpSync(path.join(SAMPLE_PROJECT, 'shop-service'), path.join(home, 'code', 'shop-service'), { recursive: true });
  fs.mkdirSync(path.join(home, 'code', 'node_modules'), { recursive: true });
  fs.mkdirSync(path.join(home, 'code', 'notes'), { recursive: true });
  fs.writeFileSync(path.join(home, 'code', 'notes', 'todo.txt'), 'nothing to scan here');
  return home;
}

test.beforeEach(async ({}, info) => {
  discoveryHome = info.title.includes('discovered') ? seedHome() : '';
  launched = await launchApp({
    size: { width: 1440, height: 1000 },
    env: discoveryHome ? { REQZEN_DISCOVERY_HOME: discoveryHome } : {},
    // The model address points at a closed port, so the chat step never depends on an Ollama that happens to run on the computer.
    seed: (userData) => fs.writeFileSync(path.join(userData, 'doc-agent-settings.json'), JSON.stringify({ provider: 'local', baseUrl: 'http://127.0.0.1:9', model: 'none' })),
  });
  nonLoopback.length = 0;
  launched.page.on('request', (request) => { if (/^https?:/i.test(request.url()) && !/^https?:\/\/(127\.0\.0\.1|localhost)[:/]/.test(request.url())) nonLoopback.push(request.url()); });
  await expect(launched.page.getByRole('heading', { level: 1 })).toBeVisible();
});
test.afterEach(async () => {
  await launched.close();
  if (discoveryHome) fs.rmSync(discoveryHome, { recursive: true, force: true });
});

const checklist = () => launched.page.getByRole('region', { name: /Getting started/ });
const goHome = (page: Page) => page.getByRole('button', { name: 'Home' }).first().click();

test('a fresh profile shows the checklist at zero, finds no projects, and makes no outside requests', async () => {
  await expect(checklist()).toBeVisible();
  await expect(checklist()).toContainText('0 of 5 done');
  await expect(checklist().getByRole('listitem')).toHaveCount(5);
  await expect(launched.page.getByText('Found on this computer')).toHaveCount(0);
  await expect(launched.page.getByText('Pick up where you left off')).toHaveCount(0);
  await launched.page.waitForTimeout(500);
  expect(nonLoopback).toEqual([]);
});

test('discovered folders appear by name, are counted without being opened, and one click scans one', async () => {
  const section = launched.page.locator('.discovered');
  await expect(section.getByText('Found on this computer')).toBeVisible();
  await expect(section.getByText('shop-service').first()).toBeVisible();
  await expect(section.getByText('node_modules')).toHaveCount(0);
  await expect(section.getByText('notes')).toHaveCount(0);
  await expect(section).toContainText(/\d+ APIs?/);
  await section.getByRole('button', { name: 'Scan shop-service' }).click();
  await expect(launched.page.locator('.operation-row').first()).toBeVisible();
  expect(nonLoopback).toEqual([]);
});

test('the checklist is completed by real events and the returning dashboard appears once there is a catalog', async () => {
  await launched.page.getByRole('button', { name: 'Open the sample (30 s)' }).click();
  await expect(launched.page.locator('.operation-row').first()).toBeVisible();
  await openOperation(launched.page, '/health');
  await launched.page.getByRole('button', { name: /^Send/ }).click();
  await expect(launched.page.locator('.response-status').first()).toContainText('200');
  await launched.page.getByRole('button', { name: 'Close request' }).click();
  await goHome(launched.page);
  await expect(checklist()).toContainText('2 of 5 done');
  await expect(launched.page.getByRole('region', { name: 'Pick up where you left off' })).toBeVisible();
  await expect(launched.page.getByText('No saved flows yet')).toBeVisible();
  await checklist().getByRole('button', { name: 'Dismiss' }).click();
  await expect(checklist()).toHaveCount(0);
  await launched.page.reload();
  await expect(launched.page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(checklist()).toHaveCount(0);
});

test('activation counters are off by default, can be turned on and viewed, and Clear or turning them off deletes them', async () => {
  await launched.page.getByRole('button', { name: 'Settings' }).first().click();
  await launched.page.locator('.settings-nav > button').filter({ has: launched.page.locator('strong', { hasText: /^Privacy/ }) }).first().click();
  const toggle = launched.page.getByRole('checkbox', { name: /Count my first steps/ });
  await expect(toggle).not.toBeChecked();
  await expect(launched.page.getByText('Seconds to first successful call')).toHaveCount(0);
  await toggle.click();
  await expect(toggle).toBeChecked();
  await expect(launched.page.getByText('Seconds to first successful call')).toBeVisible();
  await expect(launched.page.getByRole('button', { name: 'Copy as JSON' })).toBeVisible();
  await launched.page.getByRole('button', { name: 'Clear', exact: true }).click();
  // Clear deletes everything that was kept and switches counting off, so nothing is left running by accident.
  await expect(toggle).not.toBeChecked();
  await expect(launched.page.getByText('Seconds to first successful call')).toHaveCount(0);
  await toggle.click();
  await expect(toggle).toBeChecked();
  await expect(launched.page.getByText('Seconds to first successful call')).toBeVisible();
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await expect(launched.page.getByText('Seconds to first successful call')).toHaveCount(0);
  expect(nonLoopback).toEqual([]);
});
