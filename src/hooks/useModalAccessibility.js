import { useEffect, useRef } from 'react';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

function getFocusable(container) {
  if (!container) return [];

  return Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR)).filter(
    (element) =>
      element instanceof HTMLElement &&
      !element.hasAttribute('disabled') &&
      element.getAttribute('aria-hidden') !== 'true',
  );
}

// Focus for a modal dialog: in on open (`initialFocusRef`, else its first
// control), trapped inside while open, and back where it came from on close.
// Escape closes it. The dialog is the topmost layer, so it takes Escape on
// document in the capture phase, before anything underneath, and marks it
// with preventDefault so those layers (an open inline comment) leave it be.
export function useModalAccessibility({
  containerRef,
  onClose,
  initialFocusRef,
}) {
  const previousFocusRef = useRef(null);
  // The listener stays put while the dialog is open: re-adding it would run
  // the open steps again and pull focus back to the initial target
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;

    const active = document.activeElement;
    previousFocusRef.current = active instanceof HTMLElement ? active : null;

    if (!container.hasAttribute('tabindex')) {
      container.setAttribute('tabindex', '-1');
    }

    const initialTarget =
      initialFocusRef?.current || getFocusable(container)[0] || container;
    requestAnimationFrame(() => {
      if (initialTarget instanceof HTMLElement) {
        initialTarget.focus();
      }
    });

    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        if (event.defaultPrevented) return;
        event.preventDefault();
        onCloseRef.current?.();
        return;
      }

      if (event.key !== 'Tab') return;

      const focusable = getFocusable(container);
      if (focusable.length === 0) {
        event.preventDefault();
        container.focus();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const current = document.activeElement;

      if (event.shiftKey) {
        if (current === first || !container.contains(current)) {
          event.preventDefault();
          last.focus();
        }
        return;
      }

      if (current === last || !container.contains(current)) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener('keydown', handleKeyDown, true);

    return () => {
      document.removeEventListener('keydown', handleKeyDown, true);

      const previous = previousFocusRef.current;
      if (previous && typeof previous.focus === 'function') {
        requestAnimationFrame(() => {
          if (document.contains(previous)) {
            previous.focus();
          }
        });
      }
    };
  }, [containerRef, initialFocusRef]);
}
