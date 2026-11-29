import { memo, useState } from 'react';
import { CircleAlert, CircleCheck, Info } from 'lucide-react';

const ICONS = { success: CircleCheck, error: CircleAlert, info: Info };

function Toast({ toast }) {
  // Keep the last message on screen while it fades out, so the exit animates
  // the toast itself rather than an empty box.
  const [shown, setShown] = useState(toast);
  if (toast && toast !== shown) setShown(toast);

  if (!shown) {
    return <div id="toast" className="hidden" role="status" />;
  }

  const Icon = ICONS[shown.type] || Info;
  return (
    <div
      id="toast"
      className={toast ? shown.type : `${shown.type} hidden`}
      role="status"
      aria-atomic="true"
    >
      <Icon
        className="toast-icon"
        size={16}
        strokeWidth={1.75}
        aria-hidden="true"
      />
      <span className="toast-message">{shown.message}</span>
    </div>
  );
}

export default memo(Toast);
