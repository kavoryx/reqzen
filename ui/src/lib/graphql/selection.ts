// Result field selection for the GraphQL builder (step S27): default selection, tree, cost hints, permission locks.
import type { GraphqlSchema, GraphqlSchemaField } from '../../types/api.ts';
import { isJsonScalar } from './variables.ts';

export interface SelectionOptions { defaultDepth: number; autoUnwrap: string[]; maxFields: number }
export const DEFAULT_SELECTION_OPTIONS: SelectionOptions = { defaultDepth: 2, autoUnwrap: ['content'], maxFields: 200 };
export const MAX_TREE_DEPTH = 6;

export type Selection = Set<string>; // paths of selected leaf fields, such as "content.customer.id"

export interface TreeNode {
  name: string;
  path: string;
  type: string;
  typeRef: string;
  kind: 'leaf' | 'composite' | 'cycle' | 'json';
  children: TreeNode[];
  description?: string;
  deprecated?: boolean;
}

export const isComposite = (schema: GraphqlSchema | null, typeName: string): boolean => {
  const kind = schema?.types[typeName]?.kind;
  return kind === 'object' || kind === 'interface' || kind === 'union';
};

function fieldsOf(schema: GraphqlSchema | null, typeName: string): GraphqlSchemaField[] {
  const def = schema?.types[typeName];
  return def && (def.kind === 'object' || def.kind === 'interface') ? def.fields || [] : [];
}

/** The fields of a return type as a tree. A type that appears again below itself is cut with a "cycle" node. */
export function buildTree(schema: GraphqlSchema | null, typeName: string, maxDepth = MAX_TREE_DEPTH): TreeNode[] {
  const walk = (type: string, prefix: string, chain: string[], depth: number): TreeNode[] => fieldsOf(schema, type).map((f) => {
    const path = prefix ? `${prefix}.${f.name}` : f.name;
    const base = { name: f.name, path, type: f.type, typeRef: f.typeRef, description: f.description, deprecated: f.deprecated };
    if (isJsonScalar(f.type)) return { ...base, kind: 'json' as const, children: [] };
    if (!isComposite(schema, f.type)) return { ...base, kind: 'leaf' as const, children: [] };
    if (chain.includes(f.type) || depth >= maxDepth) return { ...base, kind: 'cycle' as const, children: [] };
    return { ...base, kind: 'composite' as const, children: walk(f.type, path, [...chain, f.type], depth + 1) };
  });
  return walk(typeName, '', [typeName], 1);
}

export const leafPaths = (nodes: TreeNode[]): string[] => nodes.flatMap((n) => (n.kind === 'composite' ? leafPaths(n.children) : n.kind === 'cycle' ? [] : [n.path]));

/**
 * The first selection: scalars of the object (depth 1), plus scalars of its direct object fields when defaultDepth is 2 or more.
 * A wrapper type that has one of the `autoUnwrap` fields (for example `content`) is opened: the rows' scalars are chosen, plus
 * the wrapper's own scalar fields (page size, totals). Fields behind a nested permission are left for the user to choose.
 */
export function defaultSelection(schema: GraphqlSchema | null, typeName: string, nestedLocked: Set<string> = new Set(), options: Partial<SelectionOptions> = {}): Selection {
  const { defaultDepth, autoUnwrap, maxFields } = { ...DEFAULT_SELECTION_OPTIONS, ...options };
  const selected: Selection = new Set();
  const take = (path: string) => { if (selected.size < maxFields) selected.add(path); };
  const scalarsOf = (type: string, prefix: string, depth: number, chain: string[]) => {
    for (const f of fieldsOf(schema, type)) {
      const path = prefix ? `${prefix}.${f.name}` : f.name;
      if (nestedLocked.has(path) || f.deprecated) continue;
      if (!isComposite(schema, f.type)) { if (!isJsonScalar(f.type)) take(path); }
      else if (depth < defaultDepth && !chain.includes(f.type) && !(isUnwrapField(f.name))) scalarsOf(f.type, path, depth + 1, [...chain, f.type]);
    }
  };
  const isUnwrapField = (name: string) => autoUnwrap.includes(name);
  const wrapper = fieldsOf(schema, typeName).find((f) => autoUnwrap.includes(f.name) && isComposite(schema, f.type));
  if (wrapper) {
    for (const f of fieldsOf(schema, typeName)) if (f !== wrapper && !isComposite(schema, f.type) && !isJsonScalar(f.type)) take(f.name);
    scalarsOf(wrapper.type, wrapper.name, 1, [typeName, wrapper.type]);
  } else {
    scalarsOf(typeName, '', 1, [typeName]);
  }
  return selected;
}

/** Select or clear a leaf, or every leaf under a composite node. */
export function toggle(selection: Selection, node: TreeNode, on: boolean): Selection {
  const next = new Set(selection);
  const paths = node.kind === 'composite' ? leafPaths(node.children) : node.kind === 'cycle' ? [] : [node.path];
  for (const p of paths) { if (on) next.add(p); else next.delete(p); }
  return next;
}

export interface SelectedField { name: string; children?: SelectedField[]; composite?: boolean }

/** The selected paths as nested fields in schema order, ready for buildDocument(). */
export function selectionToFields(nodes: TreeNode[], selection: Selection): SelectedField[] {
  const out: SelectedField[] = [];
  for (const n of nodes) {
    if (n.kind === 'composite') {
      const children = selectionToFields(n.children, selection);
      if (children.length > 0) out.push({ name: n.name, children, composite: true });
    } else if (n.kind !== 'cycle' && selection.has(n.path)) out.push({ name: n.name });
  }
  return out;
}

export interface CostHint { fields: number; depth: number; nestedObjects: number; warnings: string[] }

export function costHint(selection: Selection, options: Partial<SelectionOptions> = {}): CostHint {
  const { maxFields } = { ...DEFAULT_SELECTION_OPTIONS, ...options };
  const paths = [...selection];
  const objects = new Set<string>();
  let depth = 0;
  for (const p of paths) {
    const parts = p.split('.');
    depth = Math.max(depth, parts.length);
    for (let i = 1; i < parts.length; i += 1) objects.add(parts.slice(0, i).join('.'));
  }
  const warnings: string[] = [];
  if (depth > 3) warnings.push(`The selection is ${depth} levels deep. Deep selections cost the server more work, especially with batched fields.`);
  if (paths.length > maxFields) warnings.push(`More than ${maxFields} fields are selected.`);
  return { fields: paths.length, depth, nestedObjects: objects.size, warnings };
}

/** Selected paths that need a permission the operation itself does not: [{path, permissions}] for the inline "Requires ..." line. */
export function selectedLocks(selection: Selection, locks: Map<string, string[]>): { path: string; permissions: string[] }[] {
  const out: { path: string; permissions: string[] }[] = [];
  for (const [path, permissions] of locks) {
    if ([...selection].some((s) => s === path || s.startsWith(`${path}.`))) out.push({ path, permissions });
  }
  return out;
}

export const locksFrom = (nested: { path: string; permissions: string[]; dynamicPermission?: boolean }[]): Map<string, string[]> => new Map(nested.map((n) => [n.path, n.permissions]));

/** Tree nodes whose name or path contains the text, keeping their ancestors (the tree's search box). */
export function filterTree(nodes: TreeNode[], query: string): TreeNode[] {
  const q = query.trim().toLowerCase();
  if (!q) return nodes;
  const walk = (list: TreeNode[]): TreeNode[] => list.flatMap((n) => {
    const kids = walk(n.children);
    return n.name.toLowerCase().includes(q) || kids.length > 0 ? [{ ...n, children: kids.length > 0 ? kids : n.children }] : [];
  });
  return walk(nodes);
}
