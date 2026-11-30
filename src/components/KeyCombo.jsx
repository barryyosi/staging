import { modKey } from '../utils/platform';

// One way to write a chord everywhere: a keycap per key, no "+" between them.
// `mod` puts the platform modifier (⌘ or Ctrl) first.
export default function KeyCombo({ keys, mod = false }) {
  const all = mod ? [modKey, ...keys] : keys;
  return (
    <span className="kbd-combo">
      {all.map((key, i) => (
        <kbd key={`${i}-${key}`} className="kbd">
          {key}
        </kbd>
      ))}
    </span>
  );
}
