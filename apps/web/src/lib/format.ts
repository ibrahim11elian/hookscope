import { useEffect, useState } from 'react';

const clock = new Intl.DateTimeFormat(undefined, {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});
const clockMs = new Intl.DateTimeFormat(undefined, {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  fractionalSecondDigits: 3,
  hourCycle: 'h23',
});
const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' });
const shortDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const integer = new Intl.NumberFormat();

/** 14:13:51, 24-hour so a column of times lines up. */
export const formatTime = (iso: string) => clock.format(new Date(iso));
/** 14:13:51.204, for ordering events that land in the same second. */
export const formatTimeMs = (iso: string) => clockMs.format(new Date(iso));
export const formatDateTime = (iso: string) => dateTime.format(new Date(iso));
export const formatCount = (value: number) => integer.format(value);

/** "224 B", "1.2 kB"; zero is "empty" because a row has no room for "No body". */
export function formatBytes(bytes: number): string {
  if (bytes === 0) return 'empty';
  if (bytes < 1024) return `${integer.format(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} kB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function plural(count: number, one: string, many: string): string {
  return `${formatCount(count)} ${count === 1 ? one : many}`;
}

/** "just now", "12 s ago", "5 min ago", "3 h ago", then the date. */
export function formatAgo(iso: string, now: number): string {
  const seconds = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (seconds < 5) return 'just now';
  if (seconds < 60) return `${String(seconds)} s ago`;
  if (seconds < 3600) return `${String(Math.floor(seconds / 60))} min ago`;
  if (seconds < 86_400) return `${String(Math.floor(seconds / 3600))} h ago`;
  return shortDate.format(new Date(iso));
}

/** "23 h", "40 min", for a moment in the future; null once it has passed. */
export function formatUntil(iso: string, now: number): string | null {
  const seconds = Math.round((Date.parse(iso) - now) / 1000);
  if (seconds <= 0) return null;
  if (seconds < 60) return 'under a minute';
  if (seconds < 3600) return `${String(Math.floor(seconds / 60))} min`;
  return `${String(Math.floor(seconds / 3600))} h`;
}

/** The current time, refreshed on an interval, for relative timestamps. */
export function useNow(intervalMs = 15_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, intervalMs);
    return () => {
      clearInterval(timer);
    };
  }, [intervalMs]);
  return now;
}
