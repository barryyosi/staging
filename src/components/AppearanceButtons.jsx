import { memo } from 'react';
import { Moon, Palette, Sun } from 'lucide-react';
import { originFromEvent } from '../utils/appearance';

// Header controls shared by the review and preview screens: a one-click
// light/dark flip (the reveal starts from the button) and the panel itself
function AppearanceButtons({
  scheme,
  onToggleScheme,
  onOpenAppearance,
  appearanceOpen,
}) {
  const next = scheme === 'dark' ? 'light' : 'dark';
  return (
    <>
      <button
        className="theme-toggle"
        onClick={(e) => onToggleScheme(originFromEvent(e))}
        aria-label={`Switch to your ${next} theme`}
        title={`Switch to your ${next} theme (t)`}
        type="button"
        data-appearance-toggle
      >
        {scheme === 'dark' ? (
          <Moon size={18} strokeWidth={1.6} className="theme-toggle-icon" />
        ) : (
          <Sun size={18} strokeWidth={1.6} className="theme-toggle-icon" />
        )}
      </button>
      <button
        className={`theme-toggle${appearanceOpen ? ' is-open' : ''}`}
        onClick={onOpenAppearance}
        aria-label="Appearance"
        aria-expanded={appearanceOpen}
        title="Appearance: themes and fonts (T)"
        type="button"
      >
        <Palette size={18} strokeWidth={1.6} />
      </button>
    </>
  );
}

export default memo(AppearanceButtons);
