import { memo } from 'react';
import { Moon, Palette, Sun } from 'lucide-react';
import { originFromEvent } from '../utils/appearance';

// Header controls shared by the review and preview screens: a one-click
// light/dark flip (the reveal starts from the button) and the panel itself.
// Both glyphs stay mounted so the flip can turn one into the other by
// transition, which never plays on first paint.
function AppearanceButtons({
  scheme,
  onToggleScheme,
  onOpenAppearance,
  appearanceOpen,
}) {
  const isDark = scheme === 'dark';
  const next = isDark ? 'light' : 'dark';
  return (
    <>
      <button
        className="theme-toggle icon-btn"
        onClick={(e) => onToggleScheme(originFromEvent(e))}
        aria-label={`Switch to your ${next} theme`}
        title={`Switch to your ${next} theme (t)`}
        type="button"
        data-appearance-toggle
      >
        <span className="theme-toggle-icons">
          <Sun
            size={18}
            strokeWidth={1.6}
            className={`theme-toggle-icon is-sun${isDark ? '' : ' is-active'}`}
          />
          <Moon
            size={18}
            strokeWidth={1.6}
            className={`theme-toggle-icon is-moon${isDark ? ' is-active' : ''}`}
          />
        </span>
      </button>
      <button
        className={`theme-toggle icon-btn${appearanceOpen ? ' is-open' : ''}`}
        onClick={onOpenAppearance}
        aria-label="Appearance"
        aria-expanded={appearanceOpen}
        title="Appearance: themes and fonts (T)"
        type="button"
        data-appearance-trigger
      >
        <Palette size={18} strokeWidth={1.6} />
      </button>
    </>
  );
}

export default memo(AppearanceButtons);
