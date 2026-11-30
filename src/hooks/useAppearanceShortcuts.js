import { useEffect, useRef } from 'react';
import { originFromEvent } from '../utils/appearance';

// Inputs that take no typed text: letter keys stay free for the shortcuts
// while one of these has focus. Any other type (text, search, url, email,
// tel, password, number, the date fields; a missing or unknown type reads
// as text) is a text field.
const NON_TEXT_INPUTS = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'hidden',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
]);

// Keys typed into a text field, a list box or an editable region belong to
// that control (a select's type-ahead included), never to a global shortcut
export function isTypingTarget(target) {
  if (!(target instanceof HTMLElement)) return false;
  if (target.tagName === 'INPUT') return !NON_TEXT_INPUTS.has(target.type);
  return (
    target.tagName === 'TEXTAREA' ||
    target.tagName === 'SELECT' ||
    target.isContentEditable
  );
}

// t flips between the light and dark theme (the reveal starts from the
// header toggle), T opens or closes the Appearance panel. Shared by the
// review and the standalone preview so both honor what their headers
// advertise. A handler that already took the key (the theme editor, while
// it has a draft on screen) calls preventDefault to keep it.
export function useAppearanceShortcuts({
  toggleScheme,
  togglePanel,
  enabled = true,
}) {
  const latest = useRef({ toggleScheme, togglePanel, enabled });
  useEffect(() => {
    latest.current = { toggleScheme, togglePanel, enabled };
  });

  useEffect(() => {
    function onKeyDown(e) {
      const {
        enabled: on,
        toggleScheme: flip,
        togglePanel: toggle,
      } = latest.current;
      if (!on || e.defaultPrevented) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (isTypingTarget(e.target)) return;

      if (e.key === 't') {
        e.preventDefault();
        const button = document.querySelector('[data-appearance-toggle]');
        flip(button ? originFromEvent({ currentTarget: button }) : null);
      } else if (e.key === 'T' && e.shiftKey) {
        e.preventDefault();
        toggle();
      }
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);
}
