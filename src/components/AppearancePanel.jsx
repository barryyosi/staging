import { memo, useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  Check,
  Monitor,
  Moon,
  Pencil,
  Plus,
  RotateCcw,
  Sun,
  X,
} from 'lucide-react';
import ThemePreview from './ThemePreview';
import ThemeEditor from './ThemeEditor';
import {
  CODE_FONTS,
  THEMES,
  UI_FONTS,
  applyAppearance,
  completeSeeds,
  newCustomId,
  originFromEvent,
  readThemeSeeds,
} from '../utils/appearance';

const MODES = [
  { id: 'light', label: 'Light', Icon: Sun },
  { id: 'dark', label: 'Dark', Icon: Moon },
  { id: 'system', label: 'System', Icon: Monitor },
];

const CLOSE_ANIMATION_MS = 180;

function ThemeGroup({ scheme, themes, selectedId, onSelect, onEdit }) {
  const groupName = `${scheme}-theme`;
  return (
    <div
      className="theme-grid"
      role="radiogroup"
      aria-label={scheme === 'dark' ? 'Dark theme' : 'Light theme'}
    >
      {themes.map((theme) => {
        const checked = theme.id === selectedId;
        return (
          <div
            key={theme.id}
            className={`theme-card${checked ? ' is-selected' : ''}`}
          >
            <label className="theme-card-hit">
              <input
                type="radio"
                className="visually-hidden"
                name={groupName}
                value={theme.id}
                checked={checked}
                onChange={(e) => onSelect(theme.id, e)}
              />
              <ThemePreview
                themeId={theme.id}
                scheme={theme.scheme}
                seeds={theme.seeds}
              />
              <span className="theme-card-meta">
                <span className="theme-card-name">{theme.name}</span>
                <span className="theme-card-check" aria-hidden="true">
                  <Check size={12} strokeWidth={3} />
                </span>
              </span>
              {theme.note && (
                <span className="theme-card-note">{theme.note}</span>
              )}
            </label>
            {onEdit && theme.seeds && (
              <button
                type="button"
                className="theme-card-edit"
                onClick={() => onEdit(theme)}
                aria-label={`Edit ${theme.name}`}
                title={`Edit ${theme.name}`}
              >
                <Pencil size={12} strokeWidth={2} />
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

function FontGroup({ label, kind, fonts, value, onChange, sample }) {
  const attr = kind === 'ui' ? 'data-ui-font' : 'data-code-font';
  return (
    <fieldset className="appearance-section font-group">
      <legend className="appearance-label">{label}</legend>
      <div className={`font-options font-options-${kind}`}>
        {fonts.map((font) => {
          const checked = font.id === value;
          return (
            <label
              key={font.id}
              className={`font-option${checked ? ' is-selected' : ''}`}
            >
              <input
                type="radio"
                className="visually-hidden"
                name={`${kind}-font`}
                value={font.id}
                checked={checked}
                onChange={() => onChange(font.id)}
              />
              <span className="font-option-sample" {...{ [attr]: font.id }}>
                {sample}
              </span>
              <span className="font-option-name" title={font.name}>
                {font.short || font.name}
                {font.ligatures && (
                  <span className="font-option-tag">ligatures</span>
                )}
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

// Appearance: theme, fonts and code size, in a sheet that leaves the review
// visible so every change can be judged on the real diff behind it.
function AppearancePanel({ appearance, onClose }) {
  const {
    settings,
    isVSCode,
    forcedScheme,
    setMode,
    selectTheme,
    update,
    saveCustomTheme,
    deleteCustomTheme,
    resetAppearance,
  } = appearance;
  const [closing, setClosing] = useState(false);
  const [editing, setEditing] = useState(null);
  const panelRef = useRef(null);
  const closeButtonRef = useRef(null);
  const settingsRef = useRef(settings);
  const forcedRef = useRef(forcedScheme);
  const titleId = useId();
  const codeSizeId = useId();

  useEffect(() => {
    settingsRef.current = settings;
    forcedRef.current = forcedScheme;
  }, [settings, forcedScheme]);

  const requestClose = useCallback(() => {
    const reduceMotion = window.matchMedia(
      '(prefers-reduced-motion: reduce)',
    ).matches;
    if (reduceMotion) {
      onClose();
      return;
    }
    setClosing(true);
    setTimeout(onClose, CLOSE_ANIMATION_MS);
  }, [onClose]);

  // Focus moves in on open and back to the trigger on close (the sheet is
  // not modal: the review behind it stays usable)
  useEffect(() => {
    const previous = document.activeElement;
    requestAnimationFrame(() => closeButtonRef.current?.focus());
    return () => {
      if (previous instanceof HTMLElement && document.contains(previous)) {
        requestAnimationFrame(() => previous.focus());
      }
    };
  }, []);

  useEffect(() => {
    function onKeyDown(event) {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (editing) {
        event.preventDefault();
        setEditing(null);
        return;
      }
      if (panelRef.current?.contains(document.activeElement)) {
        event.preventDefault();
        requestClose();
      }
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [editing, requestClose]);

  const handleSelect = useCallback(
    (id, event) => {
      // A keyboard arrow fires change without a pointer: start the reveal
      // from the card itself
      const card = event.target.closest('.theme-card');
      const origin = card
        ? originFromEvent({ currentTarget: card })
        : originFromEvent(event);
      selectTheme(id, origin);
    },
    [selectTheme],
  );

  const startNewTheme = () => {
    const base = appearance.activeTheme || THEMES[0];
    const seeds = completeSeeds(
      readThemeSeeds(appearance.activeThemeId, settings.customThemes),
    );
    setEditing({
      isNew: true,
      theme: {
        id: newCustomId(),
        name: `${base.name.replace(/ remix$/i, '')} remix`,
        scheme: base.scheme,
        seeds,
      },
    });
  };

  const previewDraft = useCallback((draft) => {
    const current = settingsRef.current;
    const others = current.customThemes.filter((t) => t.id !== draft.id);
    applyAppearance(
      {
        ...current,
        mode: draft.scheme,
        [draft.scheme === 'dark' ? 'darkTheme' : 'lightTheme']: draft.id,
        customThemes: [...others, draft],
      },
      null,
    );
  }, []);

  const restoreAppearance = useCallback(() => {
    applyAppearance(settingsRef.current, forcedRef.current);
  }, []);

  const handleSaveTheme = (theme) => {
    // No reveal: the draft is already on screen
    saveCustomTheme(theme, null);
    setEditing(null);
  };

  const handleDeleteTheme = (id) => {
    deleteCustomTheme(id, null);
    setEditing(null);
  };

  const customLight = settings.customThemes.filter((t) => t.scheme === 'light');
  const customDark = settings.customThemes.filter((t) => t.scheme === 'dark');
  const lightThemes = [
    ...THEMES.filter((t) => t.scheme === 'light'),
    ...customLight,
  ];
  const darkThemes = [
    ...THEMES.filter((t) => t.scheme === 'dark'),
    ...customDark,
  ];
  const codeFont = CODE_FONTS.find((f) => f.id === settings.codeFont);
  // VS Code (or ?theme=) can impose a scheme; show it as the active mode
  const selectedMode = forcedScheme || settings.mode;
  const { MIN_CODE_SIZE, MAX_CODE_SIZE } = window.__stagingAppearance;
  const codeSizeProgress =
    ((settings.codeSize - MIN_CODE_SIZE) / (MAX_CODE_SIZE - MIN_CODE_SIZE)) *
    100;

  return (
    <aside
      ref={panelRef}
      className={`appearance-panel${closing ? ' is-closing' : ''}`}
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
    >
      <div className="appearance-head">
        <h2 id={titleId}>Appearance</h2>
        <button
          ref={closeButtonRef}
          type="button"
          className="appearance-icon-btn"
          onClick={requestClose}
          aria-label="Close appearance"
          title="Close (Esc)"
        >
          <X size={16} strokeWidth={1.75} />
        </button>
      </div>

      {editing ? (
        <ThemeEditor
          key={editing.theme.id}
          theme={editing.theme}
          isNew={editing.isNew}
          onPreview={previewDraft}
          onRestore={restoreAppearance}
          onSave={handleSaveTheme}
          onDelete={handleDeleteTheme}
          onBack={() => setEditing(null)}
        />
      ) : (
        <div className="appearance-body">
          <section className="appearance-section">
            <div
              className="mode-switch"
              role="radiogroup"
              aria-label="Color mode"
              data-active={selectedMode}
            >
              {MODES.map(({ id, label, Icon }) => (
                <label
                  key={id}
                  className={`mode-option${id === selectedMode ? ' is-selected' : ''}`}
                >
                  <input
                    type="radio"
                    className="visually-hidden"
                    name="color-mode"
                    value={id}
                    checked={id === selectedMode}
                    onChange={(e) =>
                      setMode(
                        id,
                        originFromEvent({
                          currentTarget: e.target.closest('label'),
                        }),
                      )
                    }
                  />
                  <Icon size={14} strokeWidth={1.75} aria-hidden="true" />
                  {label}
                </label>
              ))}
              <span className="mode-switch-thumb" aria-hidden="true" />
            </div>
            {forcedScheme && (
              <p className="appearance-hint">
                {isVSCode
                  ? `Following VS Code (${forcedScheme}). Pick a mode to override it.`
                  : `Showing ${forcedScheme} from the page address.`}
              </p>
            )}
          </section>

          <section className="appearance-section">
            <div className="appearance-section-head">
              <h3 className="appearance-label">Light theme</h3>
            </div>
            <ThemeGroup
              scheme="light"
              themes={lightThemes}
              selectedId={settings.lightTheme}
              onSelect={handleSelect}
              onEdit={(theme) => setEditing({ isNew: false, theme })}
            />
          </section>

          <section className="appearance-section">
            <div className="appearance-section-head">
              <h3 className="appearance-label">Dark theme</h3>
            </div>
            <ThemeGroup
              scheme="dark"
              themes={darkThemes}
              selectedId={settings.darkTheme}
              onSelect={handleSelect}
              onEdit={(theme) => setEditing({ isNew: false, theme })}
            />
          </section>

          <button
            type="button"
            className="new-theme-btn"
            onClick={startNewTheme}
          >
            <Plus size={14} strokeWidth={2} />
            Make your own from the current theme
          </button>

          <FontGroup
            label="Interface font"
            kind="ui"
            fonts={UI_FONTS}
            value={settings.uiFont}
            onChange={(uiFont) => update({ uiFont })}
            sample="Aa"
          />

          <FontGroup
            label="Code font"
            kind="code"
            fonts={CODE_FONTS}
            value={settings.codeFont}
            onChange={(id) => update({ codeFont: id })}
            sample="fn(x) => x !== 0"
          />

          <section className="appearance-section code-settings">
            <div className="range-field">
              <label className="appearance-label" htmlFor={codeSizeId}>
                Code size
              </label>
              <input
                id={codeSizeId}
                type="range"
                min={MIN_CODE_SIZE}
                max={MAX_CODE_SIZE}
                step={1}
                value={settings.codeSize}
                onChange={(e) => update({ codeSize: Number(e.target.value) })}
                style={{ '--range-progress': `${codeSizeProgress}%` }}
              />
              <output htmlFor={codeSizeId} className="range-value">
                {settings.codeSize}px
              </output>
            </div>

            <div className="switch-field">
              <span className="switch-copy">
                <span className="appearance-label">Ligatures</span>
                <span className="appearance-hint">
                  {codeFont?.ligatures
                    ? 'Joins => and !== into single glyphs'
                    : `${codeFont?.name || 'This font'} has none`}
                </span>
              </span>
              <button
                type="button"
                role="switch"
                className="switch"
                aria-checked={settings.ligatures}
                aria-label="Ligatures"
                onClick={() => update({ ligatures: !settings.ligatures })}
              >
                <span className="switch-thumb" />
              </button>
            </div>
          </section>

          <button
            type="button"
            className="appearance-reset"
            onClick={(e) => resetAppearance(originFromEvent(e))}
          >
            <RotateCcw size={13} strokeWidth={1.75} />
            Reset to defaults
          </button>
        </div>
      )}
    </aside>
  );
}

export default memo(AppearancePanel);
