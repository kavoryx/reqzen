import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// The GraphQL builder sits next to the Response panel, so its columns must follow its own width, not the window's.
const css = readFileSync(join(process.cwd(), 'ui/src/styles/graphql.css'), 'utf8');
const builderSource = readFileSync(join(process.cwd(), 'ui/src/screens/RequestBuilder/graphql/GraphqlBuilder.tsx'), 'utf8');

test('the builder is a size container and its columns use container queries, not window media queries', () => {
  assert.match(css, /\.gql-builder\s*\{[^}]*container:\s*gql\s*\/\s*inline-size/);
  assert.match(css, /@container gql \(min-width: \d+px\)/);
  const columns = css.split('/* Result view (S29) */')[0];
  assert.doesNotMatch(columns, /@media[^{]*min-width/, 'a window width says nothing about the width of the builder pane');
});

test('every column can shrink, so a long name cannot push into its neighbour', () => {
  assert.match(css, /\.gql-col\s*\{[^}]*min-width:\s*0/);
  assert.match(css, /\.gql-columns\s*\{[^}]*minmax\(0,\s*1fr\)/);
  assert.match(css, /\.gql-node-name\s*\{[^}]*text-overflow:\s*ellipsis/);
});

test('the three columns carry the classes the layout orders them by', () => {
  for (const name of ['gql-col-arguments', 'gql-col-document', 'gql-col-fields']) {
    assert.ok(builderSource.includes(name), `${name} is missing from GraphqlBuilder.tsx`);
    assert.ok(css.includes(`.${name}`), `${name} has no rule in graphql.css`);
  }
});
