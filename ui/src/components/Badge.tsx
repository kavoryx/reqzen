// Moved out of App.tsx (steps S06/S07). Code is unchanged; only `export` and imports were added.
import { record } from '../bridge';
import { Icon } from './Icon/index.tsx';
import type { Operation } from '../types/api.ts';

export function MethodBadge({ method }: { method: string }) {
  return <span className={`method method-${method.toLowerCase()}`}>{method}</span>;
}

export function OperationStatusBadges({ operation }: { operation: Operation }) {
  const definition = record(operation.definition);
  const detail = record(definition.operation);
  const hidden = operation.visibility === 'HIDDEN' || operation.visibility === 'INTERNAL'
    || operation.hidden === true || operation.internal === true
    || detail.hidden === true || detail.internal === true
    || detail['x-hidden'] === true || detail['x-internal'] === true;
  const deprecated = operation.lifecycleStatus === 'DEPRECATED'
    || operation.deprecated === true || detail.deprecated === true;
  const orphaned = operation.orphaned === true;
  if (!hidden && !deprecated && !orphaned) return null;

  return (
    <span className="operation-status-badges" aria-label="API status">
      {hidden && (
        <span className="operation-status operation-status-hidden" title="Hidden API">
          <span aria-hidden="true"><Icon name="eye-off" size={12} /></span>
          HIDDEN
        </span>
      )}
      {orphaned && (
        <span className="operation-status operation-status-deprecated" title="A rescan no longer finds this API. It is kept because it has your edits.">
          <span aria-hidden="true"><Icon name="alert" size={12} /></span>
          NOT IN LATEST SCAN
        </span>
      )}
      {deprecated && (
        <span className="operation-status operation-status-deprecated" title="Deprecated API">
          <span aria-hidden="true"><Icon name="alert" size={12} /></span>
          DEPRECATED
        </span>
      )}
    </span>
  );
}

/** Permissions a GraphQL operation needs, as small chips (nothing for REST). */
export function PermissionChips({ permissions, dynamic = false }: { permissions: string[]; dynamic?: boolean }) {
  if (permissions.length === 0 && !dynamic) return null;
  return (
    <span className="permission-chips">
      {permissions.slice(0, 3).map((permission) => <span className="permission-chip" key={permission} title="Permission this operation needs"><Icon name="lock" size={12} /> {permission}</span>)}
      {permissions.length > 3 && <span className="permission-chip" title={permissions.slice(3).join(', ')}>+{permissions.length - 3}</span>}
      {dynamic && <span className="permission-chip permission-dynamic" title="The permission is checked at runtime">dynamic</span>}
    </span>
  );
}
