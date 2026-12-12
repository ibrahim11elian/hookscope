import type { ReactNode } from 'react';

import { ApiError } from '../api/client';
import { Icon } from './Icons';

/** Plain-language explanation of an API or network failure, without inventing a cause. */
export function describeError(error: Error): string {
  if (!(error instanceof ApiError)) return error.message;
  if (error.code === 'NETWORK') return `${error.message} Check your connection and try again.`;
  if (error.code === 'RATE_LIMITED') return `${error.message} Wait a moment before trying again.`;
  const details = error.details.map((detail) =>
    detail.path === undefined ? detail.message : `${detail.path}: ${detail.message}`,
  );
  return [error.message, ...details].join(' ');
}

interface Props {
  readonly title: string;
  readonly error?: Error | null;
  readonly tone?: 'error' | 'warning' | 'info';
  readonly onRetry?: () => void;
  readonly retrying?: boolean;
  readonly children?: ReactNode;
}

export function Notice({
  title,
  error,
  tone = 'error',
  onRetry,
  retrying = false,
  children,
}: Props) {
  return (
    <div className={`notice notice-${tone}`} role={tone === 'error' ? 'alert' : 'status'}>
      {tone !== 'info' && <Icon name="alert" />}
      <div className="notice-body">
        <strong>{title}</strong>
        {error != null && <p>{describeError(error)}</p>}
        {children}
        {onRetry !== undefined && (
          <button type="button" className="button" disabled={retrying} onClick={onRetry}>
            <Icon name="refresh" />
            <span>{retrying ? 'Trying again…' : 'Try again'}</span>
          </button>
        )}
      </div>
    </div>
  );
}
