import { expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import type { LaunchedApp } from './launchApp';

// Shared by e2e/sample-projects.spec.ts. The sample projects, their contracts and the mock servers live in
// test/sample-projects; this file only holds the steps that go through the app's window.
export interface SampleOperation {
  method?: string; path?: string; pathParams?: Record<string, string>; query?: Record<string, string>; headers?: Record<string, string>;
  body?: unknown; scanParams?: string[]; scanBody?: boolean; known?: { params?: string; body?: string }; expect?: { status: number };
  type?: string; field?: string; arguments?: string[]; selection?: string; variables?: Record<string, unknown>; permissions?: string[]; run?: boolean;
}
export interface SampleProject {
  id: string; kind: 'rest' | 'graphql'; serviceName: string; language: string; framework: string; folder: string; supported?: boolean;
  unsupportedReason?: string; graphqlStack?: string; graphqlPath?: string; operations: SampleOperation[];
}
export interface RecordedRequest { method: string; path: string; query: Record<string, string>; headers: Record<string, string>; body: unknown; route?: string; graphql?: { field: string; variables: Record<string, unknown>; query: string } }
export interface Mock { url: string; port: number; requests: RecordedRequest[]; close(): Promise<void> }
interface SamplesApi {
  projects(): SampleProject[]; supported(): SampleProject[]; knownIssues: Record<string, string>;
  fillPath(template: string, params?: Record<string, string>): string; makeParent(opts?: { include?: SampleProject[] }): string;
  mockServer: { start(project: SampleProject): Promise<Mock> };
}
// eslint-disable-next-line @typescript-eslint/no-require-imports
export const samples = require(path.resolve(__dirname, '..', '..', 'test', 'sample-projects')) as SamplesApi;

export const ENV_ID = 'env-mock';
export const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A profile with one environment that points at the mock server, and incomplete contracts approved (most scans of source code give incomplete ones). */
export function seedProfile(baseUrl: string, preferences: Record<string, unknown> = {}) {
  return (userData: string) => {
    fs.writeFileSync(path.join(userData, 'environments.json'), JSON.stringify([{ id: ENV_ID, name: 'Mock', baseUrl, production: false, enabled: true, trustPlainHttp: true }]));
    fs.writeFileSync(path.join(userData, 'preferences.json'), JSON.stringify({ acceptAllIncompleteContracts: true, scanMode: 'automatic', ...preferences }));
  };
}

export async function openScanDialog(l: LaunchedApp, folder: string) {
  await l.chooseFolder(folder);
  await l.page.getByRole('button', { name: /Scan a local project/i }).first().click();
  await expect(l.page.getByRole('dialog', { name: 'Choose projects to scan' })).toBeVisible();
}

/**
 * Presses the scan button of the open dialog and waits until the catalog shows operations. A suggestion to keep detected GraphQL rules
 * is declined (one can appear for each GraphQL project of a parent folder).
 */
export async function scanSelected(l: LaunchedApp, count: number) {
  const { page } = l;
  await page.getByRole('button', { name: new RegExp(`^Scan ${count} projects?$`) }).click();
  const ask = page.getByRole('dialog').filter({ hasText: 'Save the detected GraphQL rules?' });
  const row = page.locator('.operation-row').first();
  for (let i = 0; i < 20; i += 1) {
    if (await row.isVisible() && !(await ask.isVisible())) break;
    if (await ask.isVisible()) await ask.getByRole('button', { name: 'Not now' }).click();
    else await page.waitForTimeout(250);
  }
  await expect(row).toBeVisible({ timeout: 60_000 });
  await expect(ask).toHaveCount(0);
}

/** The catalog opens on the first service and shows 10 rows a page. Shows every service and up to 100 rows, so counts cover the whole scan. */
export async function showEverything(page: Page) {
  await page.locator('.service-row').first().click();
  await page.locator('.pagination-size select').selectOption('100');
}

export async function closeBuilder(page: Page) {
  const close = page.getByRole('button', { name: 'Close request' });
  if (await close.isVisible()) await close.click();
  await expect(close).toHaveCount(0);
}

/**
 * Row of the catalog for one operation. A row starts with its badge (GET, POST, QUERY, MUTATION) and holds the path (REST) or the field
 * name (GraphQL) in its own <code> element, so "GET /a/{id}" never matches "GET /a/{id}/b" and "query book" never matches "query books".
 */
export function operationRow(page: Page, op: SampleOperation) {
  const label = op.field || op.path || '';
  const badge = (op.field ? op.type || 'query' : op.method || 'GET').toUpperCase();
  const code = page.locator('code').filter({ hasText: new RegExp(`^${escapeRegExp(label)}$`) });
  return page.locator('.operation-row').filter({ has: code }).filter({ hasText: new RegExp(`^${badge}`) }).first();
}

export async function openOperation(page: Page, op: SampleOperation) {
  await closeBuilder(page);
  await operationRow(page, op).click();
  await expect(page.getByRole('heading', { name: 'Request builder' })).toBeVisible();
  const auth = page.locator('details.authentication-panel');
  if ((await auth.getAttribute('open')) === null) await auth.locator('summary').click();
  await auth.getByLabel('Authentication type').selectOption('none');
  await page.locator('.request-panel').getByLabel('Environment').first().selectOption(ENV_ID);
}

/**
 * Fills the fields the scan found: path, query and header parameters of a REST operation. A field's text is "<name><kind> parameter"
 * (the hint follows the name, and a required field has "required" in between), so it is found by its accessible name, for example
 * "category query parameter" or "itemIdrequired path parameter".
 */
export async function fillParameters(page: Page, op: SampleOperation) {
  const skip = Boolean(op.known?.params);
  const headerLines: string[] = [];
  for (const entry of op.scanParams || []) {
    const [kind, name] = entry.split(':');
    const value = kind === 'path' ? op.pathParams?.[name] : kind === 'query' ? op.query?.[name] : op.headers?.[name];
    if (value === undefined || skip) continue;
    // Header parameters are not shown as fields (Settings > "Show header parameters" is off); a header is sent from "Additional headers".
    if (kind === 'header') { headerLines.push(`${name}: ${value}`); continue; }
    await page.getByRole('textbox', { name: new RegExp(`^${escapeRegExp(name)}\\s*(?:required)?\\s*${kind} parameter`) }).first().fill(value);
  }
  if (headerLines.length) await page.getByRole('textbox', { name: /^Additional headers/ }).fill(headerLines.join('\n'));
}

/** Fills the arguments of a GraphQL operation in the builder. Send stays disabled until every required argument has a value. */
export async function fillGraphqlArguments(page: Page, op: SampleOperation) {
  const group = page.getByRole('group', { name: 'Arguments' });
  const text = (value: unknown) => (value !== null && typeof value === 'object' ? JSON.stringify(value) : String(value));
  for (const [name, value] of Object.entries(op.variables || {})) {
    const box = group.getByLabel(name, { exact: true });
    if (await box.count()) { await box.first().fill(text(value)); continue; }
    // An input object can be shown as one field per member.
    if (value !== null && typeof value === 'object') {
      for (const [member, memberValue] of Object.entries(value as Record<string, unknown>)) await group.getByLabel(new RegExp(`^${escapeRegExp(member)}\\b`)).first().fill(text(memberValue));
    }
  }
}

export async function send(page: Page) {
  await page.getByRole('button', { name: /^Send\b/ }).click();
  const incomplete = page.getByRole('dialog', { name: 'Send with an incomplete API contract?' });
  await incomplete.getByRole('button', { name: 'Review and send' }).click({ timeout: 1500 }).catch(() => undefined);
}
