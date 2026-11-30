import { useRef, memo } from 'react';
import { useModalAccessibility } from '../hooks/useModalAccessibility';
import KeyCombo from './KeyCombo';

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
                <KeyCombo keys={['j']} />
              </div>
            </div>
            <div className="shortcut-row">
              <span className="shortcut-desc">Previous file</span>
              <div className="shortcut-keys">
                <KeyCombo keys={['k']} />
              </div>
            </div>
            <div className="shortcut-row">
              <span className="shortcut-desc">First file</span>
              <div className="shortcut-keys">
                <KeyCombo keys={['g']} />
                <span className="shortcut-then">then</span>
                <KeyCombo keys={['g']} />
              </div>
            </div>
            <div className="shortcut-row">
              <span className="shortcut-desc">Last file</span>
              <div className="shortcut-keys">
                <KeyCombo keys={['G']} />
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
                <KeyCombo keys={['x']} />
              </div>
            </div>
            <div className="shortcut-row">
              <span className="shortcut-desc">Collapse/expand all</span>
              <div className="shortcut-keys">
                <KeyCombo keys={['z']} />
              </div>
            </div>
            <div className="shortcut-row">
              <span className="shortcut-desc">Unified / side-by-side</span>
              <div className="shortcut-keys">
                <KeyCombo keys={['s']} />
              </div>
            </div>
            <div className="shortcut-row">
              <span className="shortcut-desc">Switch light / dark theme</span>
              <div className="shortcut-keys">
                <KeyCombo keys={['t']} />
              </div>
            </div>
            <div className="shortcut-row">
              <span className="shortcut-desc">
                Appearance: themes and fonts
              </span>
              <div className="shortcut-keys">
                <KeyCombo keys={['T']} />
              </div>
            </div>
            <div className="shortcut-row">
              <span className="shortcut-desc">Show this help</span>
              <div className="shortcut-keys">
                <KeyCombo keys={['?']} />
              </div>
            </div>
          </div>

          <div className="shortcut-category">
            <h3 className="shortcut-category-title">Commit</h3>
            <div className="shortcut-row">
              <span className="shortcut-desc">Open the commit dialog</span>
              <div className="shortcut-keys">
                <KeyCombo mod keys={['Enter']} />
              </div>
            </div>
            <div className="shortcut-row">
              <span className="shortcut-desc">Close the dialog</span>
              <div className="shortcut-keys">
                <KeyCombo keys={['Esc']} />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default memo(ShortcutsModal);
