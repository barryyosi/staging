import { memo, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronRight,
  Trash2,
  TriangleAlert,
} from 'lucide-react';
import {
  SEED_FIELDS,
  SYNTAX_FIELDS,
  THEMES,
  auditSeeds,
  auditSeparation,
  completeSeeds,
  readSchemeTints,
  readThemeSeeds,
} from '../utils/appearance';
import { normalizeHex } from '../utils/color';
import { isTypingTarget } from '../hooks/useAppearanceShortcuts';

// One decimal, rounded down: a value just short of its minimum never shows
// as the minimum itself next to a warning
const oneDecimal = (value) => (Math.floor(value * 10) / 10).toFixed(1);

function ColorField({ field, value, onChange }) {
  const id = useId();
  const [text, setText] = useState(value);
  const [shown, setShown] = useState(value);

  // Keep the text box in step with the swatch and with a "start from" reset
  if (shown !== value) {
    setShown(value);
    setText(value);
  }

  const commitText = () => {
    const next = normalizeHex(text);
    if (next) onChange(field.key, next);
    else setText(value);
  };

  return (
    <div className="color-field">
      <label className="color-field-swatch" style={{ '--swatch': value }}>
        <input
          type="color"
          value={value}
          onChange={(e) => onChange(field.key, e.target.value)}
          aria-label={`${field.label} color`}
        />
      </label>
      <label className="color-field-label" htmlFor={id}>
        {field.label}
      </label>
      <input
        id={id}
        className="color-field-hex"
        value={text}
        spellCheck={false}
        maxLength={7}
        onChange={(e) => setText(e.target.value)}
        onBlur={commitText}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commitText();
          }
        }}
      />
    </div>
  );
}

// Builds or edits a custom theme. The whole app is the preview: every change
// is painted live (through `onPreview`), and leaving without saving puts the
// committed appearance back.
function ThemeEditor({
  theme,
  isNew,
  onPreview,
  onRestore,
  onSave,
  onDelete,
  onBack,
}) {
  const [draft, setDraft] = useState(theme);
  const [baseId, setBaseId] = useState('');
  const [syntaxOpen, setSyntaxOpen] = useState(false);
  const nameId = useId();
  const baseSelectId = useId();
  const nameRef = useRef(null);
  const savedRef = useRef(false);
  const lastFocusRef = useRef(null);
  const dirty = JSON.stringify(draft) !== JSON.stringify(theme);
  const dirtyRef = useRef(dirty);

  useEffect(() => {
    dirtyRef.current = dirty;
  }, [dirty]);

  useEffect(() => {
    nameRef.current?.focus();
    nameRef.current?.select();
  }, []);

  // The draft owns the screen while it is edited, so the global t / T and
  // the header's light/dark toggle must not repaint over it. Taken in the
  // capture phase, before the global handler (which skips a key that is
  // already handled) and before the toggle's own click handler: t does
  // nothing here, and a click on the toggle, or T with unsaved changes,
  // brings focus back to the editor rather than switching theme or closing
  // the sheet and losing the draft.
  useEffect(() => {
    const returnFocus = () => {
      const last = lastFocusRef.current;
      (last?.isConnected ? last : nameRef.current)?.focus();
    };
    function onKeyDown(event) {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (isTypingTarget(event.target)) return;
      if (event.key === 't') {
        event.preventDefault();
      } else if (event.key === 'T' && event.shiftKey && dirtyRef.current) {
        event.preventDefault();
        returnFocus();
      }
    }
    function onClick(event) {
      if (!event.target.closest?.('[data-appearance-toggle]')) return;
      event.preventDefault();
      event.stopPropagation();
      returnFocus();
    }
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('click', onClick, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('click', onClick, true);
    };
  }, []);

  useEffect(() => {
    onPreview(draft);
  }, [draft, onPreview]);

  // Leaving by any route but Save restores what was there before
  useEffect(
    () => () => {
      if (!savedRef.current) onRestore();
    },
    [onRestore],
  );

  const checks = useMemo(
    () => auditSeeds(draft.seeds, readSchemeTints(draft.scheme)),
    [draft.seeds, draft.scheme],
  );
  const failing = checks.filter((c) => !c.pass).length;
  const apart = useMemo(
    () => auditSeparation(draft.seeds, readSchemeTints(draft.scheme)),
    [draft.seeds, draft.scheme],
  );
  const apartFailing = apart.filter((c) => !c.pass).length;

  const setSeed = (key, value) =>
    setDraft((prev) => ({
      ...prev,
      seeds: completeSeeds({ ...prev.seeds, [key]: value }),
    }));

  const startFrom = (id) => {
    setBaseId(id);
    const base = THEMES.find((t) => t.id === id);
    if (!base) return;
    setDraft((prev) => ({
      ...prev,
      scheme: base.scheme,
      seeds: completeSeeds(readThemeSeeds(id)),
    }));
  };

  const save = () => {
    savedRef.current = true;
    onSave({ ...draft, name: draft.name.trim() || 'Untitled' });
  };

  return (
    <div
      className="theme-editor"
      onFocus={(event) => {
        lastFocusRef.current = event.target;
      }}
    >
      <div className="appearance-subhead">
        <button
          type="button"
          className="appearance-icon-btn"
          onClick={onBack}
          aria-label="Back to themes without saving"
          title="Back without saving"
        >
          <ArrowLeft size={16} strokeWidth={1.75} />
        </button>
        <h3>{isNew ? 'New theme' : 'Edit theme'}</h3>
        <span className="appearance-scheme-tag">
          {draft.scheme === 'dark' ? 'Dark' : 'Light'}
        </span>
      </div>

      <div className="theme-editor-body">
        <div className="field-row">
          <label className="field-label" htmlFor={nameId}>
            Name
          </label>
          <input
            id={nameId}
            ref={nameRef}
            className="field-input"
            value={draft.name}
            maxLength={40}
            onChange={(e) =>
              setDraft((prev) => ({ ...prev, name: e.target.value }))
            }
          />
        </div>

        <div className="field-row">
          <label className="field-label" htmlFor={baseSelectId}>
            Start from
          </label>
          <select
            id={baseSelectId}
            className="field-input"
            value={baseId}
            onChange={(e) => startFrom(e.target.value)}
          >
            <option value="" disabled>
              Pick a theme to copy…
            </option>
            <optgroup label="Light">
              {THEMES.filter((t) => t.scheme === 'light').map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </optgroup>
            <optgroup label="Dark">
              {THEMES.filter((t) => t.scheme === 'dark').map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </optgroup>
          </select>
        </div>

        <fieldset className="color-fields">
          <legend className="appearance-label">Colors</legend>
          {SEED_FIELDS.map((field) => (
            <ColorField
              key={field.key}
              field={field}
              value={draft.seeds[field.key]}
              onChange={setSeed}
            />
          ))}
        </fieldset>

        <div className="syntax-disclosure">
          <button
            type="button"
            className="syntax-disclosure-toggle"
            aria-expanded={syntaxOpen}
            onClick={() => setSyntaxOpen((open) => !open)}
          >
            <ChevronRight size={14} strokeWidth={2} />
            Syntax colors
          </button>
          {syntaxOpen && (
            <fieldset className="color-fields">
              <legend className="visually-hidden">Syntax colors</legend>
              {SYNTAX_FIELDS.map((field) => (
                <ColorField
                  key={field.key}
                  field={field}
                  value={draft.seeds[field.key]}
                  onChange={setSeed}
                />
              ))}
            </fieldset>
          )}
        </div>

        <section
          className="contrast-checks"
          aria-labelledby={`${nameId}-checks`}
        >
          <h4 id={`${nameId}-checks`} className="appearance-label">
            Readability
            <span className={`contrast-summary${failing ? ' is-low' : ''}`}>
              {failing ? `${failing} below target` : 'All readable'}
            </span>
          </h4>
          <ul>
            {checks.map((check) => (
              <li
                key={check.label}
                className={check.pass ? 'is-pass' : 'is-low'}
              >
                <span
                  className="contrast-sample"
                  style={{ color: check.fg, background: check.bg }}
                  aria-hidden="true"
                >
                  Aa
                </span>
                <span className="contrast-name">{check.label}</span>
                <span className="contrast-ratio">
                  {oneDecimal(check.ratio)}:1
                  {!check.pass && (
                    <span className="contrast-min" aria-hidden="true">
                      {' '}
                      / {check.min}
                    </span>
                  )}
                </span>
                {check.pass ? (
                  <Check size={14} strokeWidth={2.25} aria-label="Readable" />
                ) : (
                  <TriangleAlert
                    size={14}
                    strokeWidth={2}
                    aria-label={`Below ${check.min}:1`}
                  />
                )}
              </li>
            ))}
          </ul>
        </section>

        <section
          className="contrast-checks"
          aria-labelledby={`${nameId}-apart`}
        >
          <h4 id={`${nameId}-apart`} className="appearance-label">
            Tell apart
            <span
              className={`contrast-summary${apartFailing ? ' is-low' : ''}`}
            >
              {apartFailing ? `${apartFailing} to fix` : 'All distinct'}
            </span>
          </h4>
          <ul>
            {apart.map((check) => (
              <li
                key={check.label}
                className={check.pass ? 'is-pass' : 'is-low'}
              >
                <span
                  className="contrast-sample apart-sample"
                  style={{ '--sample-a': check.a, '--sample-b': check.b }}
                  aria-hidden="true"
                />
                <span className="contrast-name">{check.label}</span>
                {/* Color difference (OKLab × 100); for the tint, how much of
                    the accent the row carries */}
                <span className="contrast-ratio">
                  {oneDecimal(check.distance)}
                  {!check.pass && (
                    <span className="contrast-min" aria-hidden="true">
                      {' '}
                      / {check.min}
                    </span>
                  )}
                </span>
                {check.pass ? (
                  <Check
                    size={14}
                    strokeWidth={2.25}
                    aria-label={check.kind === 'tint' ? 'Shows' : 'Distinct'}
                  />
                ) : (
                  <TriangleAlert
                    size={14}
                    strokeWidth={2}
                    aria-label={
                      check.kind === 'tint'
                        ? `Too faint, needs ${check.min}`
                        : `Too close, needs ${check.min}`
                    }
                  />
                )}
              </li>
            ))}
          </ul>
        </section>
      </div>

      <div className="theme-editor-actions">
        {!isNew && (
          <button
            type="button"
            className="btn btn-ghost btn-danger-text"
            onClick={() => onDelete(draft.id)}
          >
            <Trash2 size={14} strokeWidth={1.75} />
            Delete
          </button>
        )}
        <span className="theme-editor-actions-spacer" />
        <button type="button" className="btn btn-secondary" onClick={onBack}>
          Cancel
        </button>
        <button type="button" className="btn btn-primary" onClick={save}>
          {isNew ? 'Save theme' : 'Save changes'}
        </button>
      </div>
    </div>
  );
}

export default memo(ThemeEditor);
