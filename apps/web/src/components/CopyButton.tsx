import { useEffect, useId, useRef, useState } from 'react';

import { copyText } from '../lib/clipboard';
import { Icon } from './Icons';

interface Props {
  /** The exact text placed on the clipboard. */
  readonly value: string;
  /** Visible button text, e.g. "Copy URL". With `iconOnly` it becomes the accessible name. */
  readonly label: string;
  /** Accessible name when the visible label is ambiguous out of context. */
  readonly accessibleLabel?: string;
  readonly copiedMessage?: string;
  readonly className?: string;
  readonly iconOnly?: boolean;
}

type CopyState = 'idle' | 'copied' | 'failed';

/**
 * Copies on click and says so. When the browser refuses, the same text appears selected in a
 * read-only field so it can be copied by hand; nothing is lost.
 */
export function CopyButton({
  value,
  label,
  accessibleLabel,
  copiedMessage = 'Copied',
  className = 'button',
  iconOnly = false,
}: Props) {
  const [state, setState] = useState<CopyState>('idle');
  const fallbackRef = useRef<HTMLTextAreaElement>(null);
  const fallbackId = useId();

  useEffect(() => {
    if (state !== 'copied') return;
    const timer = setTimeout(() => {
      setState('idle');
    }, 2_000);
    return () => {
      clearTimeout(timer);
    };
  }, [state]);

  useEffect(() => {
    if (state !== 'failed') return;
    fallbackRef.current?.focus();
    fallbackRef.current?.select();
  }, [state]);

  // A changed value makes a pending fallback misleading.
  useEffect(() => {
    setState('idle');
  }, [value]);

  const name = accessibleLabel ?? (iconOnly ? label : undefined);

  return (
    <>
      <button
        type="button"
        className={`${className}${iconOnly ? ' button-icon' : ''}`}
        aria-label={name}
        title={iconOnly ? label : undefined}
        onClick={() => {
          void copyText(value).then((ok) => {
            setState(ok ? 'copied' : 'failed');
          });
        }}
      >
        <Icon name={state === 'copied' ? 'check' : 'copy'} />
        {!iconOnly && <span>{state === 'copied' ? copiedMessage : label}</span>}
      </button>
      <span className="visually-hidden" role="status">
        {state === 'copied' ? copiedMessage : ''}
      </span>
      {state === 'failed' && (
        <div className="copy-fallback">
          <label htmlFor={fallbackId}>
            This browser blocked clipboard access. The text is selected below; copy it with your
            keyboard.
          </label>
          <textarea
            id={fallbackId}
            ref={fallbackRef}
            readOnly
            rows={Math.min(8, value.split('\n').length + 1)}
            value={value}
            spellCheck={false}
          />
          <button
            type="button"
            className="button button-quiet button-sm"
            onClick={() => {
              setState('idle');
            }}
          >
            Done
          </button>
        </div>
      )}
    </>
  );
}
