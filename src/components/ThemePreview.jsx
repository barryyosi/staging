import { memo } from 'react';
import { defaultThemeFor } from '../utils/appearance';

function seedStyle(seeds) {
  if (!seeds) return undefined;
  const style = {};
  for (const [key, value] of Object.entries(seeds)) style[`--c-${key}`] = value;
  return style;
}

// A thumbnail of the review screen painted in one theme. It is a real
// `.theme-scope`, so it derives every token from that theme's seeds exactly
// as the app does: what you see here is what you get. A custom theme's seeds
// sit on top of its scheme's default, as they do on <html>.
function ThemePreview({ themeId, scheme, seeds }) {
  return (
    <div
      className="theme-scope theme-preview"
      data-theme={seeds ? defaultThemeFor(scheme) : themeId}
      data-scheme={scheme}
      style={seedStyle(seeds)}
      aria-hidden="true"
    >
      <div className="tp-bar">
        <span className="tp-crumb" />
        <span className="tp-crumb tp-crumb-short" />
        <span className="tp-action" />
      </div>
      <div className="tp-file">
        <div className="tp-line tp-hunk">@@ -3 +3 @@</div>
        <div className="tp-line tp-del">
          <span className="tp-num">3</span>
          <span className="tp-kw">let</span> total ={' '}
          <span className="tp-num-lit">0</span>;
        </div>
        <div className="tp-line tp-add">
          <span className="tp-num">3</span>
          <span className="tp-kw">const</span> total ={' '}
          <span className="tp-fn">sum</span>(
          <span className="tp-str">&apos;cart&apos;</span>);
        </div>
        <div className="tp-line">
          <span className="tp-num">4</span>
          <span className="tp-com">{'// ship it'}</span>
        </div>
      </div>
    </div>
  );
}

export default memo(ThemePreview);
