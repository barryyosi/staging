import { useRef, memo } from 'react';
import { useModalAccessibility } from '../hooks/useModalAccessibility';
import { modKey } from '../utils/platform';

function ShortcutsModal({ onClose }) {
  const titleId = 'shortcuts-modal-title';
  const modalRef = useRef(null);

  useModalAccessibility({
    containerRef: modalRef,
    onClose,
  });

  const handleOverlayClick = (e) => {
    if (e.target === e.currentTarget) {
      onClose();
    }
  };

  return (
    <div className="modal-overlay" onClick={handleOverlayClick}>
      <div
        ref={modalRef}
        className="modal-shortcuts"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <h2 id={titleId}>Keyboard shortcuts</h2>

        <div className="shortcuts-grid">
          <div className="shortcut-category">
            <h3 className="shortcut-category-title">Navigation</h3>
            <div className="shortcut-row">
              <span className="shortcut-desc">Next file</span>
              <div className="shortcut-keys">
                <kbd className="shortcut-key">j</kbd>
              </div>
            </div>
            <div className="shortcut-row">
              <span className="shortcut-desc">Previous file</span>
              <div className="shortcut-keys">
                <kbd className="shortcut-key">k</kbd>
              </div>
            </div>
            <div className="shortcut-row">
              <span className="shortcut-desc">First file</span>
              <div className="shortcut-keys">
                <kbd className="shortcut-key">g</kbd>
                <span className="shortcut-then">then</span>
                <kbd className="shortcut-key">g</kbd>
              </div>
            </div>
            <div className="shortcut-row">
              <span className="shortcut-desc">Last file</span>
              <div className="shortcut-keys">
                <kbd className="shortcut-key">G</kbd>
              </div>
            </div>
          </div>

          <div className="shortcut-category">
            <h3 className="shortcut-category-title">Actions</h3>
            <div className="shortcut-row">
              <span className="shortcut-desc">
                Toggle collapse current file
              </span>
              <div className="shortcut-keys">
                <kbd className="shortcut-key">x</kbd>
              </div>
            </div>
            <div className="shortcut-row">
              <span className="shortcut-desc">Collapse/expand all</span>
              <div className="shortcut-keys">
                <kbd className="shortcut-key">z</kbd>
              </div>
            </div>
            <div className="shortcut-row">
              <span className="shortcut-desc">Switch light / dark theme</span>
              <div className="shortcut-keys">
                <kbd className="shortcut-key">t</kbd>
              </div>
            </div>
            <div className="shortcut-row">
              <span className="shortcut-desc">
                Appearance: themes and fonts
              </span>
              <div className="shortcut-keys">
                <kbd className="shortcut-key">T</kbd>
              </div>
            </div>
            <div className="shortcut-row">
              <span className="shortcut-desc">Show this help</span>
              <div className="shortcut-keys">
                <kbd className="shortcut-key">?</kbd>
              </div>
            </div>
          </div>

          <div className="shortcut-category">
            <h3 className="shortcut-category-title">Commit</h3>
            <div className="shortcut-row">
              <span className="shortcut-desc">Open the commit dialog</span>
              <div className="shortcut-keys">
                <kbd className="shortcut-key">{modKey}</kbd>
                <span className="shortcut-then">+</span>
                <kbd className="shortcut-key">↵</kbd>
              </div>
            </div>
            <div className="shortcut-row">
              <span className="shortcut-desc">Close the dialog</span>
              <div className="shortcut-keys">
                <kbd className="shortcut-key">Esc</kbd>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default memo(ShortcutsModal);
