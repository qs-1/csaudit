import { useSyncExternalStore } from 'react';

export const ROUTES = ['import', 'overview', 'planner', 'gpa', 'transcript', 'seats', 'path', 'degrees', 'docs'] as const;
export type Route = (typeof ROUTES)[number];

const parts = () => window.location.hash.replace(/^#\/?/, '').split('/');
const read = (): Route => {
  const h = parts()[0] as Route;
  return ROUTES.includes(h) ? h : 'import';
};
const param = () => { const p = parts()[1] ?? ''; try { return decodeURIComponent(p); } catch { return p; } };
const subscribe = (cb: () => void) => { window.addEventListener('hashchange', cb); return () => window.removeEventListener('hashchange', cb); };

export function useRoute(): Route {
  return useSyncExternalStore(
    subscribe,
    read,
    () => 'import' as Route,
  );
}

/** What follows the screen in the address: "#/degrees/chem" gives "chem". Empty when there is nothing. */
export const useParam = () => useSyncExternalStore(subscribe, param, () => '');

export function go(route: Route, item?: string) {
  // The shell scrolls to the top once the new screen is in place.
  const to = `/${route}${item ? `/${encodeURIComponent(item)}` : ''}`;
  if (window.location.hash !== `#${to}`) window.location.hash = to;
}
