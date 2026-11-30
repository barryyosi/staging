import { useState, useCallback, useEffect, useLayoutEffect } from 'react';
import { slideIntoWindow } from '../utils/popupPlacement';

// Open/close state for a non-modal popover anchored to a trigger button,
// both inside `wrapRef`. Deliberately not useModalAccessibility: that
// focus-traps, which fights the text fields inside these popovers.
// - The trigger toggles it; a pointerdown outside the wrap closes it and
//   leaves focus where the pointer put it, and so does focus landing on
//   anything outside (Tab, Shift+Tab, a dialog opening), even when it comes
//   from the page rather than from inside the popover.
// - Escape closes it and puts focus back on the trigger. Spread the returned
//   `onKeyDown` on the wrap: an Escape from inside goes first to whatever
//   inside handles it (a note editor), then to the popover. One from
//   anywhere else (focus left on the page by a click on the popup's text) is
//   taken on document in the capture phase. Either way it is marked with
//   preventDefault, so the layers underneath leave it alone.
// - With `keepInWindow`, the popup (the element the trigger's aria-controls
//   names) slides along the bar to stay inside the window at any width.
export function useDismissablePopover({
  wrapRef,
  triggerRef,
  keepInWindow = false,
}) {
  const [isOpen, setIsOpen] = useState(false);

  const close = useCallback(
    (restoreFocus = true) => {
      // Back on the trigger before the popup unmounts, so focus never drops
      // to the page in between; unless focus has already moved on elsewhere
      const active = document.activeElement;
      const movedOn =
        active &&
        active !== document.body &&
        !wrapRef.current?.contains(active);
      if (restoreFocus && !movedOn) {
        triggerRef.current?.focus({ preventScroll: true });
      }
      setIsOpen(false);
    },
    [triggerRef, wrapRef],
  );

  const open = useCallback(() => setIsOpen(true), []);
  const toggle = useCallback(() => setIsOpen((prev) => !prev), []);

  const onKeyDown = useCallback(
    (event) => {
      if (!isOpen || event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      close(true);
    },
    [close, isOpen],
  );

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!isOpen || !wrap) return undefined;

    function handlePointerDown(event) {
      if (!wrap.contains(event.target)) close(false);
    }

    function handleKeyDown(event) {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (wrap.contains(event.target)) return;
      event.preventDefault();
      close(true);
    }

    // Only focus landing somewhere counts: a blur to nowhere (a click on the
    // popup's text, the window losing focus) keeps it open
    function handleFocusIn(event) {
      if (!wrap.contains(event.target)) close(false);
    }

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown, true);
    document.addEventListener('focusin', handleFocusIn);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown, true);
      document.removeEventListener('focusin', handleFocusIn);
    };
  }, [close, isOpen, wrapRef]);

  const placePopup = useCallback(() => {
    const id = triggerRef.current?.getAttribute('aria-controls');
    const popup = id && document.getElementById(id);
    if (popup) slideIntoWindow(popup);
  }, [triggerRef]);

  // Before the first paint, and again on every render while open: the
  // trigger moves whenever the bar around it changes
  useLayoutEffect(() => {
    if (isOpen && keepInWindow) placePopup();
  });

  // The window and the controls beside the trigger resizing move it too.
  // Created after the header's own fitting observer, so this one measures
  // once the header has taken its narrower form
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!isOpen || !keepInWindow || !wrap) return undefined;
    const observer = new ResizeObserver(placePopup);
    observer.observe(document.documentElement);
    if (wrap.parentElement) observer.observe(wrap.parentElement);
    return () => observer.disconnect();
  }, [isOpen, keepInWindow, placePopup, wrapRef]);

  return { isOpen, open, close, toggle, onKeyDown };
}
