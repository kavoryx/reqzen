// The platform the page runs on, read from the root element that App sets (data-platform). Server rendering and tests
// have no document, so they get macOS.
import type { Platform } from '../bridge.ts';

export function currentPlatform(): Platform {
  if (typeof document === 'undefined') return 'mac';
  const value = document.documentElement.dataset.platform;
  return value === 'win' || value === 'linux' ? value : 'mac';
}
