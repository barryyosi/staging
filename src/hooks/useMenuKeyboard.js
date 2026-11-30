import { useCallback, useEffect, useRef } from 'react';
import { flushSync } from 'react-dom';

const ITEM_SELECTOR =
  '[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]';

function menuItems(root) {
  if (!root) return [];
  return [...root.querySelectorAll(ITEM_SELECTOR)].filter(
    (item) => !item.disabled,
  );
}

// A radio menu opens on its checked choice; any other menu on its first item
function initialMenuItem(root) {
  const items = menuItems(root);
  return (
    items.find(
      (item) =>
        item.getAttribute('role') === 'menuitemradio' &&
        item.getAttribute('aria-checked') === 'true',
    ) || items[0]
  );
}

const endItem = (items, end) =>
  end === 'last' ? items[items.length - 1] : items[0];

// The end of the list a menu opened from its button's arrow keys lands on,
// keyed by the button: set by handleMenuButtonKeyDown, read once as the menu
// mounts
const openingEnd = new WeakMap();

// A menu button's own keys (the WAI-ARIA menu button pattern): ArrowDown
// opens its menu on the first item, ArrowUp on the last. Enter and Space
// already open it as a click does, on its usual item. `onToggle` is the
// button's click handler. Use as the trigger's onKeyDown.
export function handleMenuButtonKeyDown(event, { isOpen, onToggle }) {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  event.preventDefault();
  const end = event.key === 'ArrowUp' ? 'last' : 'first';
  if (isOpen) {
    const menu = document.getElementById(
      event.currentTarget.getAttribute('aria-controls'),
    );
    endItem(menuItems(menu), end)?.focus();
    return;
  }
  openingEnd.set(event.currentTarget, end);
  onToggle();
}

function takeOpeningEnd(trigger) {
  const end = trigger && openingEnd.get(trigger);
  if (trigger) openingEnd.delete(trigger);
  return end;
}

// Focus handling for a popup that is mounted only while it is open and is
// anchored to a trigger button: focus moves into it on open (`initialFocus`
// picks where), Escape closes it and puts focus back on the trigger, and a
// pointerdown outside both closes it and leaves focus where the pointer put
// it. Returns `close(restoreFocus)` for the popup's own actions.
export function usePopupFocus({ popupRef, triggerRef, onClose, initialFocus }) {
  const onCloseRef = useRef(onClose);
  const initialFocusRef = useRef(initialFocus);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  const close = useCallback(
    (restoreFocus = true) => {
      // Focus the trigger before the popup unmounts, so it never drops to
      // the page in between
      if (restoreFocus) triggerRef.current?.focus();
      onCloseRef.current();
    },
    [triggerRef],
  );

  useEffect(() => {
    if (popupRef.current) initialFocusRef.current?.(popupRef.current)?.focus();
  }, [popupRef]);

  useEffect(() => {
    const isOutside = (target) =>
      !popupRef.current?.contains(target) &&
      !triggerRef.current?.contains(target);

    function handlePointerDown(event) {
      if (isOutside(event.target)) close(false);
    }

    // Focus landing anywhere else (a dialog opened by its shortcut) closes
    // the popup too, so it never sits under that layer taking its Escape
    function handleFocusIn(event) {
      if (isOutside(event.target)) close(false);
    }

    // Capture phase: the topmost popup takes Escape before anything below
    // it (an open panel, an expanded comment) closes as well
    function handleKeyDown(event) {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      event.preventDefault();
      close(true);
    }

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown, true);
    document.addEventListener('focusin', handleFocusIn);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown, true);
      document.removeEventListener('focusin', handleFocusIn);
    };
  }, [close, popupRef, triggerRef]);

  return close;
}

// The WAI-ARIA menu button pattern for role="menu" popups (items carry
// role menuitem / menuitemcheckbox / menuitemradio and tabIndex -1):
// ArrowUp/ArrowDown move with wrap-around, Home/End jump to the ends, a
// letter jumps to the next item starting with it, Tab and Shift+Tab close the
// menu (Tab then moves on from the trigger, Shift+Tab stops on it), plus
// everything usePopupFocus does. With a `filterRef` (a text input above the
// items) focus starts in the filter, ArrowDown enters the list, ArrowUp from
// the first item goes back, and typing from the list goes to the filter.
// Opened from the button's arrow keys (handleMenuButtonKeyDown) it starts on
// the first or last item instead, past the filter.
// Spread the returned `onKeyDown` onto the popup's root element.
export function useMenuKeyboard({ menuRef, triggerRef, onClose, filterRef }) {
  const close = usePopupFocus({
    popupRef: menuRef,
    triggerRef,
    onClose,
    initialFocus: (popup) => {
      const end = takeOpeningEnd(triggerRef.current);
      if (end) return endItem(menuItems(popup), end);
      return filterRef?.current || initialMenuItem(popup);
    },
  });

  const onKeyDown = useCallback(
    (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const filter = filterRef?.current;
      const inFilter = Boolean(filter) && event.target === filter;
      const items = menuItems(menuRef.current);
      const index = items.indexOf(document.activeElement);
      const focusAt = (i) => items[(i + items.length) % items.length]?.focus();

      if (event.key === 'Tab') {
        // Both close onto the trigger; Tab then carries on from there. The
        // menu unmounts right away, so the browser's next stop is the
        // control after the trigger and never one of the menu's own
        if (event.shiftKey) event.preventDefault();
        flushSync(() => close(true));
        return;
      }

      let handled = true;
      if (event.key === 'ArrowDown') {
        focusAt(inFilter ? 0 : index + 1);
      } else if (event.key === 'ArrowUp') {
        if (filter && index === 0) filter.focus();
        else focusAt(inFilter || index === -1 ? -1 : index - 1);
      } else if (!inFilter && event.key === 'Home') {
        focusAt(0);
      } else if (!inFilter && event.key === 'End') {
        focusAt(-1);
      } else if (!inFilter && event.key.length === 1 && event.key !== ' ') {
        if (filter) {
          // Let the character land in the filter
          filter.focus();
          event.stopPropagation();
          return;
        }
        const char = event.key.toLowerCase();
        const order = [...items.slice(index + 1), ...items.slice(0, index + 1)];
        order
          .find((item) =>
            item.textContent.trim().toLowerCase().startsWith(char),
          )
          ?.focus();
      } else {
        handled = false;
      }

      if (handled) {
        event.preventDefault();
        // Keep the app's single-key shortcuts out while a menu has focus
        event.stopPropagation();
      }
    },
    [close, filterRef, menuRef],
  );

  return { onKeyDown, close };
}
