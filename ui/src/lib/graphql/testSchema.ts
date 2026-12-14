// A small schema for tests, shaped like the compact schema stored in a snapshot (see lib/graphql/scan.js).
import type { GraphqlSchema } from '../../types/api.ts';

const f = (name: string, typeRef: string, extra: Record<string, unknown> = {}) => {
  const list = typeRef.startsWith('[');
  const bare = typeRef.replace(/[[\]!]/g, '');
  return { name, type: bare, typeRef, list, nonNull: typeRef.endsWith('!'), ...extra };
};

export const testSchema: GraphqlSchema = {
  types: {
    String: { kind: 'scalar' }, Int: { kind: 'scalar' }, Boolean: { kind: 'scalar' }, ID: { kind: 'scalar' }, Float: { kind: 'scalar' },
    Long: { kind: 'scalar' }, DateTime: { kind: 'scalar' }, Object: { kind: 'scalar' },
    Direction: { kind: 'enum', values: ['ASC', 'DESC'] },
    OrderStatus: { kind: 'enum', values: ['OPEN', 'SHIPPED', 'FULFILLED'] },
    Sort: { kind: 'input', fields: [f('field', 'String!'), f('direction', 'Direction', { default: 'ASC' })] },
    Customer: { kind: 'object', fields: [f('id', 'ID!'), f('name', 'String'), f('email', 'String')] },
    Item: { kind: 'object', fields: [f('id', 'ID!'), f('name', 'String!'), f('price', 'Long')] },
    Order: { kind: 'object', fields: [f('id', 'ID!'), f('status', 'OrderStatus!'), f('items', '[Item!]!'), f('customer', 'Customer'), f('total', 'Long'), f('meta', 'Object')] },
    OrderPage: { kind: 'object', fields: [f('content', '[Order]'), f('totalElements', 'Long'), f('totalPages', 'Int')] },
    Node: { kind: 'object', fields: [f('id', 'ID!'), f('parent', 'Node'), f('label', 'String')] },
  },
  rootTypes: { query: 'Query', mutation: 'Mutation', subscription: 'Subscription' },
};
