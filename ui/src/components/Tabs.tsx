export interface TabItem<T extends string> { id: T; label: string; count?: number }

// A tab list with the ARIA wiring used by the Library: tab ids are `${idPrefix}-tab-<id>`, panels `${idPrefix}-panel-<id>`.
export function Tabs<T extends string>({ tabs, active, onSelect, label, idPrefix, className }: {
  tabs: TabItem<T>[];
  active: T;
  onSelect: (id: T) => void;
  label: string;
  idPrefix: string;
  className?: string;
}) {
  return (
    <div className={className} role="tablist" aria-label={label}>
      {tabs.map((tab) => (
        <button
          key={tab.id}
          id={`${idPrefix}-tab-${tab.id}`}
          type="button"
          role="tab"
          aria-selected={active === tab.id}
          aria-controls={`${idPrefix}-panel-${tab.id}`}
          className={active === tab.id ? 'selected' : ''}
          onClick={() => onSelect(tab.id)}
        >{tab.label}{tab.count !== undefined && <span>{tab.count}</span>}</button>
      ))}
    </div>
  );
}
