import { useLayoutEffect } from 'react';

// How far an open popup keeps from the window's edges
const WINDOW_GUTTER = 12;

// Slides the popup sideways until it sits inside the window, a gutter clear
// of both edges, and caps its width at the room between the gutters. Reads
// the layout box (offsetLeft, offsetWidth), which neither the entrance
// animation's scale nor the slide itself changes. The popup's CSS applies
// --popover-shift and --popover-max-width.
export function slideIntoWindow(popup) {
  const parent = popup.offsetParent;
  if (!parent) return;
  const room = document.documentElement.clientWidth;
  popup.style.setProperty(
    '--popover-max-width',
    `${room - 2 * WINDOW_GUTTER}px`,
  );
  const left =
    parent.getBoundingClientRect().left + parent.clientLeft + popup.offsetLeft;
  const right = left + popup.offsetWidth;
  const shift =
    left < WINDOW_GUTTER
      ? WINDOW_GUTTER - left
      : Math.min(0, room - WINDOW_GUTTER - right);
  popup.style.setProperty('--popover-shift', `${shift}px`);
}

// A popup that mounts open (a header menu) keeps inside the window: placed
// before its first paint, and again whenever the window or its header
// changes size
export function useKeepInWindow(popupRef) {
  useLayoutEffect(() => {
    const popup = popupRef.current;
    if (!popup) return undefined;
    const place = () => slideIntoWindow(popup);
    place();
    const observer = new ResizeObserver(place);
    observer.observe(document.documentElement);
    if (popup.parentElement) observer.observe(popup.parentElement);
    return () => observer.disconnect();
  }, [popupRef]);
}
