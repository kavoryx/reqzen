import assert from 'node:assert/strict';
import test from 'node:test';
import { driftHeadline, scannedOperationsFor, type DriftReport } from './drift.ts';

const report = (breaking: number, nonBreaking: number, info: number): DriftReport => ({ findings: [], summary: { breaking, nonBreaking, info, otherOnlyTypes: 0 } });

test('the headline counts each severity and says when there is no difference', () => {
  assert.equal(driftHeadline(report(0, 0, 0)), 'No differences.');
  assert.equal(driftHeadline(report(2, 1, 0)), '2 breaking, 1 non-breaking');
  assert.equal(driftHeadline(report(0, 0, 1)), '1 note');
  assert.equal(driftHeadline(null), '');
});

test('only GraphQL operations of the same service are sent for comparison, trimmed down', () => {
  const graphql = { field: 'orders', returnType: 'OrderPage', returnTypeRef: 'OrderPage', returnTypeShape: { list: false, nonNull: false }, arguments: [{ name: 'page', type: 'Int', typeRef: 'Int', default: '0', extra: 'x' }] };
  const out = scannedOperationsFor([
    { protocol: 'graphql', serviceId: 's1', operationType: 'query', graphql },
    { protocol: 'graphql', serviceId: 's2', operationType: 'query', graphql },
    { protocol: 'rest', serviceId: 's1' },
  ], 's1');
  assert.equal(out.length, 1);
  assert.deepEqual(out[0].graphql.arguments, [{ name: 'page', type: 'Int', typeRef: 'Int', default: '0' }]);
});
