// Scrolling helpers shared by every jump in the app (file and comment jumps,
// the sidebar following the active file).

// A long smooth scroll is travel; with reduced motion the jump lands at once
export function scrollBehavior() {
  if (typeof window === 'undefined' || !window.matchMedia) return 'smooth';
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ? 'auto'
    : 'smooth';
}

// Height of the sticky app header, from the --app-header-height token
export function appHeaderHeight() {
  const value = getComputedStyle(document.documentElement).getPropertyValue(
    '--app-header-height',
  );
  return parseFloat(value) || 64;
}
