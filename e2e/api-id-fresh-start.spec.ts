import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { launchApp, type LaunchedApp } from './helpers/launchApp';

// When Recent APIs and Favorites begin to use the shared API id, the old lists (which could not tell GraphQL APIs apart)
// start fresh once. The old favourites are copied to library.before-api-id.json first, collections are kept, and a second
// start does not clear anything again.
let launched: LaunchedApp;
test.afterEach(async () => { await launched.close(); });

const item = { serviceName: 'shop', contractVersion: 'v1', httpMethod: 'GET', pathTemplate: '/items', summary: 'List', contextPath: '', defaultBody: '' };

test('the first start with the shared API id clears old favourites after a backup, keeps collections, and runs once', async () => {
  launched = await launchApp({
    size: { width: 1200, height: 800 },
    seed: (userData) => {
      fs.writeFileSync(path.join(userData, 'library.json'), JSON.stringify({ favourites: [item], collections: [{ id: 'col:1', name: 'Mine', items: [item] }], hiddenApis: [] }));
    },
  });
  const userData = launched.userData;
  const read = (name: string) => JSON.parse(fs.readFileSync(path.join(userData, name), 'utf8'));
  await expect.poll(() => fs.existsSync(path.join(userData, 'api-id-migration.json'))).toBe(true);
  expect(read('library.json').favourites).toHaveLength(0);
  expect(read('library.json').collections[0].items).toHaveLength(1);
  expect(read('library.before-api-id.json').favourites).toHaveLength(1);
  expect(read('api-id-migration.json').favouritesCleared).toBe(1);

  // A favourite saved afterwards survives the next start.
  const saved = read('library.json');
  fs.writeFileSync(path.join(userData, 'library.json'), JSON.stringify({ ...saved, favourites: [item] }));
  await launched.app.close();
  launched = await launchApp({ size: { width: 1200, height: 800 }, userData });
  await expect(launched.page.locator('body')).toBeVisible();
  expect(read('library.json').favourites).toHaveLength(1);
});
