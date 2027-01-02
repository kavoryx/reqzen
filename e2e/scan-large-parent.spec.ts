import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchApp, type LaunchedApp } from './helpers/launchApp';

// A parent folder with many projects (Spring Boot services and a GraphQL service) used to be cut off after 5,000
// matching files in total, so the GraphQL service was missing from the list and was never scanned.
const fixtures = path.resolve(__dirname, '..', 'test', 'fixtures');
let launched: LaunchedApp;
let parent = '';
test.beforeEach(() => {
  parent = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-large-parent-'));
  fs.cpSync(path.join(fixtures, 'graphql-spring-sample'), path.join(parent, 'aa-graphql'), { recursive: true });
  fs.cpSync(path.join(fixtures, 'spring-placeholder-sample'), path.join(parent, 'bb-alerts'), { recursive: true });
  const big = path.join(parent, 'zz-big', 'src', 'main', 'java', 'com', 'example', 'big');
  fs.mkdirSync(big, { recursive: true });
  fs.writeFileSync(path.join(parent, 'zz-big', 'pom.xml'), '<project><modelVersion>4.0.0</modelVersion><artifactId>big</artifactId></project>');
  for (let i = 0; i < 5200; i += 1) fs.writeFileSync(path.join(big, `C${i}.java`), `package com.example.big; class C${i} {}\n`);
});
test.afterEach(async () => {
  await launched.close();
  fs.rmSync(parent, { recursive: true, force: true });
});

test('every project of a large parent folder is listed, the GraphQL service included, and one scan reads them all', async () => {
  launched = await launchApp({ size: { width: 1440, height: 1000 } });
  const { page } = launched;
  await launched.chooseFolder(parent);
  await page.getByRole('button', { name: /Scan a local project/i }).first().click();
  await expect(page.getByRole('dialog', { name: 'Choose projects to scan' })).toBeVisible({ timeout: 30000 });
  const graphql = page.locator('.project-select-row', { hasText: 'books-service' });
  await expect(graphql).toBeVisible();
  await expect(graphql).toContainText('3 APIs');
  await expect(page.locator('.project-select-row', { hasText: 'alerts-service' })).toContainText('4 APIs');
  await page.getByRole('button', { name: 'Select all' }).click();
  await page.getByRole('button', { name: /^Scan 2 projects$/ }).click();
  const ask = page.getByRole('dialog').filter({ hasText: 'Save the detected GraphQL rules?' });
  await expect(ask).toBeVisible({ timeout: 15000 });
  await ask.getByRole('button', { name: 'Not now' }).click();
  await expect(ask).toHaveCount(0);
  await page.locator('.service-row').first().click();
  await expect(page.locator('.operation-row')).toHaveCount(7);
  await expect(page.locator('.operation-row', { hasText: /book/i }).first()).toBeVisible();
  await expect(page.locator('.operation-row', { hasText: '/health/ping' })).toHaveCount(1);
});
