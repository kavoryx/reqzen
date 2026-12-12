// Moved out of App.tsx (steps S06/S07). Code is unchanged; only `export` and imports were added.
import { useEffect } from 'react';

export function useDismissDetailsMenus() {
  useEffect(() => {
    const closeOutside = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      document.querySelectorAll<HTMLDetailsElement>('.request-action-menu[open], .library-item-actions[open]')
        .forEach((menu) => {
          if (!menu.contains(target)) menu.open = false;
        });
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      const menus = document.querySelectorAll<HTMLDetailsElement>('.request-action-menu[open], .library-item-actions[open]');
      if (!menus.length) return;
      const firstSummary = menus[0].querySelector('summary');
      menus.forEach((menu) => { menu.open = false; });
      firstSummary?.focus();
      event.stopPropagation();
    };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, []);
}
