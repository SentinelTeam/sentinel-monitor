// A second icon beside the page's ⓘ: the ⓘ says what the page is, this one lists the keyboard shortcuts (the same list as the panel
// that `?` opens, from shortcuts.ts). A tooltip on hover or keyboard focus, like the ⓘ; styles in globals.css.
import { HELP } from './shortcuts';

export function KeysInfo() {
  return (
    <span className="info keys-info">
      <button type="button" className="info-icon" aria-label="Keyboard shortcuts">
        {/* drawn, not the ⌨ character: that one is a colour emoji on some systems and a different glyph on others */}
        <svg viewBox="0 0 16 16" width="10" height="10" aria-hidden="true" focusable="false">
          <rect x="1" y="3" width="14" height="10" rx="1.6" fill="none" stroke="currentColor" strokeWidth="1.4" />
          <path
            d="M4 6.2h.1M7.95 6.2h.1M11.9 6.2h.1M4.5 9.6h7"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      </button>
      <span className="info-tip keys-tip" role="tooltip">
        <span className="keys-tip-title">Keyboard</span>
        {HELP.map((h) => (
          <span key={h.what} className="kb-row">
            <span className="kb-keys">
              {h.keys.map((k) => (
                <kbd key={k}>{k}</kbd>
              ))}
            </span>
            <span>{h.what}</span>
          </span>
        ))}
      </span>
    </span>
  );
}
