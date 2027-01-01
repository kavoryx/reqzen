// The fields to ask for (step S27): nested checkboxes with permission locks, a search box and a cost hint.
// Groups (nested objects) can be folded away; everything starts open so nothing is hidden until the user chooses to.
import { useMemo, useState } from 'react';
import { Icon } from '../../../components/Icon/index.tsx';
import { costHint, filterTree, leafPaths, selectedLocks, toggle, type Selection, type TreeNode } from '../../../lib/graphql/selection.ts';

function Node({ node, selection, locks, onChange, depth, closed, forceOpen, onToggleOpen }: { node: TreeNode; selection: Selection; locks: Map<string, string[]>; onChange: (next: Selection) => void; depth: number; closed: Set<string>; forceOpen: boolean; onToggleOpen: (path: string) => void }) {
  const lock = locks.get(node.path);
  const leaves = node.kind === 'composite' ? leafPaths(node.children) : [node.path];
  const chosen = leaves.filter((p) => selection.has(p)).length;
  const state = node.kind === 'cycle' ? 'off' : chosen === 0 ? 'off' : chosen === leaves.length ? 'on' : 'some';
  const expandable = node.kind === 'composite' && node.children.length > 0;
  const expanded = expandable && (forceOpen || !closed.has(node.path));
  return (
    <li>
      <div className="gql-node-row" style={{ paddingLeft: depth * 14 }}>
      {expandable
        ? <button type="button" className="gql-twisty" aria-expanded={expanded} aria-label={`${expanded ? 'Collapse' : 'Expand'} ${node.name}`} onClick={() => onToggleOpen(node.path)}><Icon name={expanded ? 'chevron-down' : 'chevron-right'} size={14} /></button>
        : <span className="gql-twisty-gap" aria-hidden="true" />}
      <label className="gql-node">
        <input
          type="checkbox"
          checked={state === 'on'}
          disabled={node.kind === 'cycle'}
          ref={(el) => { if (el) el.indeterminate = state === 'some'; }}
          onChange={(event) => onChange(toggle(selection, node, event.target.checked))}
        />
        <span className="gql-node-name" title={node.name}>{node.name}</span>
        <code className="gql-node-type">{node.typeRef}</code>
        {lock && <span className="permission-chip" title="Needs an extra permission"><Icon name="lock" size={12} /> {lock.join(', ') || 'permission'}</span>}
        {node.kind === 'json' && <small className="gql-hint">JSON, shape unknown</small>}
        {node.kind === 'cycle' && <small className="gql-hint">repeats an outer type; not expanded</small>}
        {node.deprecated && <small className="gql-hint">deprecated</small>}
      </label>
      </div>
      {expanded && <ul>{node.children.map((child) => <Node key={child.path} node={child} selection={selection} locks={locks} onChange={onChange} depth={depth + 1} closed={closed} forceOpen={forceOpen} onToggleOpen={onToggleOpen} />)}</ul>}
    </li>
  );
}

export function SelectionTree({ tree, selection, locks, onChange, maxFields }: { tree: TreeNode[]; selection: Selection; locks: Map<string, string[]>; onChange: (next: Selection) => void; maxFields: number }) {
  const [query, setQuery] = useState('');
  const [closed, setClosed] = useState<Set<string>>(() => new Set());
  const groups = useMemo(() => {
    const out: string[] = [];
    const walk = (nodes: TreeNode[]) => nodes.forEach((n) => { if (n.kind === 'composite' && n.children.length > 0) { out.push(n.path); walk(n.children); } });
    walk(tree);
    return out;
  }, [tree]);
  const toggleOpen = (path: string) => setClosed((current) => { const next = new Set(current); if (!next.delete(path)) next.add(path); return next; });
  const searching = query.trim() !== '';
  const shown = useMemo(() => filterTree(tree, query), [tree, query]);
  const hint = useMemo(() => costHint(selection, { maxFields }), [selection, maxFields]);
  const lockNotes = selectedLocks(selection, locks);
  if (tree.length === 0) return <p className="gql-empty">The result type has no fields to choose (it is a plain value).</p>;
  return (
    <div className="gql-selection">
      <div className="gql-tree-tools">
        <input type="search" aria-label="Search fields" placeholder="Search fields" value={query} onChange={(event) => setQuery(event.target.value)} />
        {groups.length > 0 && !searching && (
          <span className="gql-tree-fold" role="group" aria-label="Fold groups">
            <button type="button" className="text-button" disabled={closed.size === groups.length} onClick={() => setClosed(new Set(groups))}>Collapse all</button>
            <button type="button" className="text-button" disabled={closed.size === 0} onClick={() => setClosed(new Set())}>Expand all</button>
          </span>
        )}
      </div>
      <ul className="gql-tree" role="tree" aria-label="Fields to return">
        {shown.map((node) => <Node key={node.path} node={node} selection={selection} locks={locks} onChange={onChange} depth={0} closed={closed} forceOpen={searching} onToggleOpen={toggleOpen} />)}
      </ul>
      <p className="gql-cost" role="status">{hint.fields} fields · {hint.nestedObjects} nested objects · depth {hint.depth}</p>
      {hint.warnings.map((w) => <p className="gql-warning" role="alert" key={w}>{w}</p>)}
      {lockNotes.map((n) => <p className="gql-warning" key={n.path}>Requires <code>{n.permissions.join(', ')}</code> to select {n.path}.</p>)}
    </div>
  );
}
