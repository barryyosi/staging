// A press made while a theme reveal plays. Chromium hit-tests a running
// view transition to <html>, so the press, and the click it makes, would
// land there instead of on what is under the pointer. The caller ends the
// reveal at once (as a rapid change does) and hands the press over here, to
// take effect as if no reveal had been running:
// - The pointerdown and mousedown are replayed on the element under the
//   pointer, then what a mousedown does by default unless a handler cancels
//   it: focus moves, a text field takes the caret where it was pressed, and
//   a press on text starts a selection that the drag extends.
// - The click goes where it would have gone: the common ancestor of where
//   the press went down and came up.
// - Hover is still on <html> just after the reveal ends and catches up with
//   the pointer a frame later, so a control shown only on a hovered row (a
//   gutter "+", a sidebar stage button) is not under the pointer yet. When
//   one is there, the press and what follows are held until hover has
//   caught up, then replayed. Otherwise the press is handed over at once,
//   so typing straight after it lands in the field it focused.
// Only trusted events are handled: the copies dispatched here pass by.

// What a press focuses: the nearest focusable element under the pointer
const FOCUSABLE = [
  'a[href]',
  'button:not(:disabled)',
  'input:not(:disabled)',
  'select:not(:disabled)',
  'textarea:not(:disabled)',
  'summary',
  'iframe',
  '[tabindex]',
  '[contenteditable]:not([contenteditable="false"])',
].join(',');

// Pressed, these start no text selection and keep the one there is
const KEEPS_SELECTION = 'a[href], button, input, select, iframe';

const PRESS_EVENTS = [
  'pointerdown',
  'mousedown',
  'pointermove',
  'mousemove',
  'pointerup',
  'mouseup',
  'pointercancel',
  'click',
  'auxclick',
  'dblclick',
];
const CLICKS = new Set(['click', 'auxclick', 'dblclick']);
// Hover catches up in a frame; a pointer over nothing that takes hover is
// given up on after a few
const MAX_HOVER_FRAMES = 6;

// The press being handed over, until its click
let current = null;

// Dispatches a copy of `event` on `target`; false when a handler cancelled it
function dispatchCopy(event, target) {
  return target.dispatchEvent(new event.constructor(event.type, event));
}

function elementAt(event) {
  return (
    document.elementFromPoint(event.clientX, event.clientY) ??
    document.documentElement
  );
}

function commonAncestor(a, b) {
  let node = a.isConnected ? a : b;
  while (node && !node.contains(b)) node = node.parentElement;
  return node ?? document.documentElement;
}

// Whether a control lies under the point inside the element hit there: one
// that would have been hit itself if it took the pointer, so it is waiting
// for hover to reach its row
function controlWaitsForHover(hit, event) {
  const { clientX: x, clientY: y } = event;
  for (const control of hit.querySelectorAll(FOCUSABLE)) {
    const box = control.getBoundingClientRect();
    if (x >= box.left && x < box.right && y >= box.top && y < box.bottom) {
      return true;
    }
  }
  return false;
}

function whenHoverCaughtUp(signal, callback) {
  let frames = 0;
  const check = () => {
    if (signal.aborted) return;
    const caughtUp = document.documentElement.querySelector(':hover');
    if (caughtUp || ++frames > MAX_HOVER_FRAMES) callback();
    else requestAnimationFrame(check);
  };
  requestAnimationFrame(check);
}

function caretAt(event) {
  return document.caretPositionFromPoint?.(event.clientX, event.clientY);
}

// A text field takes the caret where it was pressed, and the drag selects
// from there, to either end once it leaves the field
function selectInField(field, event) {
  const offsetAt = (at) => {
    const caret = caretAt(at);
    if (caret?.offsetNode === field) return caret.offset;
    return at.clientX < field.getBoundingClientRect().left
      ? 0
      : field.value.length;
  };
  const anchor = offsetAt(event);
  field.setSelectionRange(anchor, anchor);
  return (move) => {
    const offset = offsetAt(move);
    if (offset < anchor) field.setSelectionRange(offset, anchor, 'backward');
    else field.setSelectionRange(anchor, offset, 'forward');
  };
}

// A press on text starts a selection there (or extends the one there is,
// with Shift), and the drag extends it
function selectInPage(event) {
  const selection = document.getSelection();
  const extendTo = (at) => {
    const caret = caretAt(at);
    if (caret) selection.extend(caret.offsetNode, caret.offset);
  };
  const caret = caretAt(event);
  if (!caret) return null;
  if (event.shiftKey && selection.rangeCount) extendTo(event);
  else selection.collapse(caret.offsetNode, caret.offset);
  return extendTo;
}

// What a mousedown does by default, done by hand because the real one
// landed on <html>: focus moves, and the primary button places the caret or
// starts a selection. As after a click, only a field that takes typed text
// shows its focus ring. Returns what the drag that follows does, if any.
function pressDefaults(event, pressed) {
  const control = pressed.closest(FOCUSABLE);
  if (control) {
    control.focus({
      preventScroll: true,
      focusVisible: control.matches(':read-write'),
    });
  } else {
    document.activeElement?.blur?.();
  }
  if (event.button !== 0) return null;
  if (typeof control?.selectionStart === 'number') {
    return selectInField(control, event);
  }
  // A button, a link or another field leaves the selection as it is
  if (control?.matches(KEEPS_SELECTION)) return null;
  if (getComputedStyle(pressed).userSelect === 'none') return null;
  return selectInPage(event);
}

export function handOverPress(down) {
  current?.abort();
  current = null;
  const root = document.documentElement;
  if (!down.isTrusted || down.target !== root) return;

  const handover = new AbortController();
  current = handover;
  handover.signal.addEventListener('abort', () => {
    if (current === handover) current = null;
  });
  let pressed = null; // what the press went down on, once known
  let released = null; // where it came up
  let mouseSuppressed = false; // the pointerdown was cancelled
  let dragSelection = null; // what a drag with the button held selects

  // Each event goes where it would have gone: `replay` for one held until
  // the target was known, otherwise it is on its way
  const deliver = (event, replay) => {
    const { type } = event;
    if (type === 'pointerdown') {
      // A later press lands by itself. A cancelled pointerdown sends no
      // mouse events after it, as natively.
      if (!replay) handover.abort();
      else mouseSuppressed = !dispatchCopy(event, pressed);
    } else if (type === 'pointercancel') {
      if (replay) dispatchCopy(event, pressed);
      handover.abort();
    } else if (type === 'mousedown') {
      // On <html> the browser would take focus to the page
      event.stopImmediatePropagation();
      event.preventDefault();
      if (!mouseSuppressed && dispatchCopy(event, pressed)) {
        dragSelection = pressDefaults(event, pressed);
      }
    } else if (mouseSuppressed && type.startsWith('mouse')) {
      event.stopImmediatePropagation();
    } else if (type === 'mousemove') {
      if (dragSelection && event.buttons & 1) dragSelection(event);
    } else if (type === 'pointerup' || type === 'mouseup') {
      // One held from before hover caught up goes where the pointer is now
      const target = replay ? elementAt(event) : event.target;
      if (replay) dispatchCopy(event, target);
      if (type === 'mouseup') {
        released = target;
        dragSelection = null;
      }
    } else if (CLICKS.has(type)) {
      if (replay || event.target === root) {
        event.stopImmediatePropagation();
        const target = commonAncestor(pressed, released ?? elementAt(event));
        dispatchCopy(event, target);
      }
      // A double click's dblclick comes in the same task as its click
      if (type === 'dblclick') handover.abort();
      else setTimeout(() => handover.abort());
    }
  };

  // While held, moves are dropped and the rest queued for the replay
  const held = [];
  const handle = (event) => {
    if (!event.isTrusted) return;
    if (pressed && !held.length) {
      deliver(event, false);
      return;
    }
    event.stopImmediatePropagation();
    if (event.type === 'mousedown') event.preventDefault();
    if (!event.type.endsWith('move')) held.push(event);
  };
  // The replay keeps the browser's rhythm, a task per pointer event with
  // the mouse events and clicks it sets off: a handler of the mousedown
  // (a range drag) has rendered before the mouseup comes
  const replayHeld = () => {
    do {
      if (handover.signal.aborted) return;
      deliver(held.shift(), true);
    } while (held.length && !held[0].type.startsWith('pointer'));
    if (held.length) setTimeout(replayHeld);
  };
  for (const type of PRESS_EVENTS) {
    window.addEventListener(type, handle, {
      capture: true,
      signal: handover.signal,
    });
  }

  down.stopImmediatePropagation();
  const hit = elementAt(down);
  if (!controlWaitsForHover(hit, down)) {
    pressed = hit;
    deliver(down, true);
    return;
  }
  held.push(down);
  whenHoverCaughtUp(handover.signal, () => {
    pressed = elementAt(down);
    replayHeld();
  });
}
