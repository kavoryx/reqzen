// The fields to ask for (step S27): nested checkboxes with permission locks, a search box and a cost hint.
import { useMemo, useState } from 'react';
import { Icon } from '../../../components/Icon/index.tsx';
import { costHint, filterTree, leafPaths, selectedLocks, toggle, type Selection, type TreeNode } from '../../../lib/graphql/selection.ts';

function Node({ node, selection, locks, onChange, depth }: { node: TreeNode; selection: Selection; locks: Map<string, string[]>; onChange: (next: Selection) => void; depth: number }) {
  const lock = locks.get(node.path);
  const leaves = node.kind === 'composite' ? leafPaths(node.children) : [node.path];
  const chosen = leaves.filter((p) => selection.has(p)).length;
  const state = node.kind === 'cycle' ? 'off' : chosen === 0 ? 'off' : chosen === leaves.length ? 'on' : 'some';
  return (
    <li>
      <label className="gql-node" style={{ paddingLeft: depth * 14 }}>
        <input
          type="checkbox"
          checked={state === 'on'}
          disabled={node.kind === 'cycle'}
          ref={(el) => { if (el) el.indeterminate = state === 'some'; }}
          onChange={(event) => onChange(toggle(selection, node, event.target.checked))}
        />
        <span className="gql-node-name">{node.name}</span>
        <code className="gql-node-type">{node.typeRef}</code>
        {lock && <span className="permission-chip" title="Needs an extra permission"><Icon name="lock" size={12} /> {lock.join(', ') || 'permission'}</span>}
        {node.kind === 'json' && <small className="gql-hint">JSON, shape unknown</small>}
        {node.kind === 'cycle' && <small className="gql-hint">repeats an outer type; not expanded</small>}
        {node.deprecated && <small className="gql-hint">deprecated</small>}
      </label>
      {node.kind === 'composite' && <ul>{node.children.map((child) => <Node key={child.path} node={child} selection={selection} locks={locks} onChange={onChange} depth={depth + 1} />)}</ul>}
    </li>
  );
}

export function SelectionTree({ tree, selection, locks, onChange, maxFields }: { tree: TreeNode[]; selection: Selection; locks: Map<string, string[]>; onChange: (next: Selection) => void; maxFields: number }) {
  const [query, setQuery] = useState('');
  const shown = useMemo(() => filterTree(tree, query), [tree, query]);
  const hint = useMemo(() => costHint(selection, { maxFields }), [selection, maxFields]);
  const lockNotes = selectedLocks(selection, locks);
  if (tree.length === 0) return <p className="gql-empty">The result type has no fields to choose (it is a plain value).</p>;
  return (
    <div className="gql-selection">
      <input type="search" aria-label="Search fields" placeholder="Search fields" value={query} onChange={(event) => setQuery(event.target.value)} />
      <ul className="gql-tree" role="tree" aria-label="Fields to return">
        {shown.map((node) => <Node key={node.path} node={node} selection={selection} locks={locks} onChange={onChange} depth={0} />)}
      </ul>
      <p className="gql-cost" role="status">{hint.fields} fields · {hint.nestedObjects} nested objects · depth {hint.depth}</p>
      {hint.warnings.map((w) => <p className="gql-warning" role="alert" key={w}>{w}</p>)}
      {lockNotes.map((n) => <p className="gql-warning" key={n.path}>Requires <code>{n.permissions.join(', ')}</code> to select {n.path}.</p>)}
    </div>
  );
}
