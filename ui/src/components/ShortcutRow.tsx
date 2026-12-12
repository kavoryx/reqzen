// Moved out of App.tsx (steps S06/S07). Code is unchanged; only `export` and imports were added.

export function ShortcutRow({ label, keys }: { label: string; keys: string }) {
  return <div className="shortcut-row"><span>{label}</span><kbd>{keys}</kbd></div>;
}
