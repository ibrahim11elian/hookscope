import { useEffect, useId, useRef, type ReactNode } from 'react';

import { Icon } from './Icons';

interface Props {
  readonly title: string;
  readonly description?: ReactNode;
  readonly onClose: () => void;
  readonly children: ReactNode;
  readonly footer?: ReactNode;
}

/**
 * A native modal dialog that slides in from the right. The browser provides the focus trap, Escape
 * and the inert background; focus starts on the title so screen readers announce the sheet.
 */
export function Sheet({ title, description, onClose, children, footer }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const id = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) return;
    if (!dialog.open) dialog.showModal();
    headingRef.current?.focus();
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className="sheet"
      aria-labelledby={`${id}-title`}
      onClose={onClose}
      onClick={(event) => {
        // A click on the backdrop lands on the dialog element itself.
        if (event.target === event.currentTarget) dialogRef.current?.close();
      }}
    >
      <div className="sheet-inner">
        <header className="sheet-head">
          <div>
            <h2 id={`${id}-title`} ref={headingRef} tabIndex={-1}>
              {title}
            </h2>
            {description !== undefined && <p>{description}</p>}
          </div>
          <button
            type="button"
            className="btn btn-icon"
            aria-label="Close"
            onClick={() => dialogRef.current?.close()}
          >
            <Icon name="close" size={14} />
          </button>
        </header>
        <div className="sheet-body">{children}</div>
        {footer !== undefined && <footer className="sheet-foot">{footer}</footer>}
      </div>
    </dialog>
  );
}
