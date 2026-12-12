/** A small authored icon set: 16px grid, 1.5px round strokes, currentColor. */
const paths = {
  copy: 'M5.5 5.5V3.25c0-.41.34-.75.75-.75h6.5c.41 0 .75.34.75.75v6.5c0 .41-.34.75-.75.75H10.5M3.25 5.5h6.5c.41 0 .75.34.75.75v6.5c0 .41-.34.75-.75.75h-6.5a.75.75 0 0 1-.75-.75v-6.5c0-.41.34-.75.75-.75Z',
  check: 'M3 8.5 6.5 12 13 4.5',
  back: 'M13 8H3.5M7.5 3.5 3 8l4.5 4.5',
  arrow: 'M3 8h9.5M8.5 3.5 13 8l-4.5 4.5',
  chevron: 'M6 3.5 10.5 8 6 12.5',
  eye: 'M1.75 8S4 3.5 8 3.5 14.25 8 14.25 8 12 12.5 8 12.5 1.75 8 1.75 8ZM8 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z',
  eyeOff:
    'M2.5 2.5l11 11M6.6 6.6a2 2 0 0 0 2.8 2.8M4.3 4.6C2.7 5.7 1.75 8 1.75 8S4 12.5 8 12.5c1.3 0 2.4-.45 3.35-1.1M7 3.6c.32-.06.66-.1 1-.1 4 0 6.25 4.5 6.25 4.5s-.5 1-1.45 2.1',
  agent: 'M2.5 3.5h11v7h-11zM5.5 13.5h5M8 10.5v3M5 6l1.75 1.5L5 9M8.5 9h2.5',
  terminal: 'M2.5 3h11v10h-11zM5 6.5l2 1.75L5 10M8.5 10H11',
  alert:
    'M8 5.5v3.25M8 11.1v.15M7.13 2.5 1.6 12a1 1 0 0 0 .87 1.5h11.06a1 1 0 0 0 .87-1.5L8.87 2.5a1 1 0 0 0-1.74 0Z',
  refresh: 'M13.25 3.5v3h-3M2.75 12.5v-3h3M12.6 6.5A5 5 0 0 0 3.6 5M3.4 9.5a5 5 0 0 0 9 1.5',
  close: 'M4 4l8 8M12 4l-8 8',
  panelLeft: 'M2.5 3h11v10h-11zM6 3v10',
  panelRight: 'M2.5 3h11v10h-11zM10 3v10',
  plus: 'M8 3v10M3 8h10',
  search: 'M7 12a5 5 0 1 0 0-10 5 5 0 0 0 0 10ZM10.5 10.5 14 14',
  replay: 'M2.5 8a5.5 5.5 0 1 0 1.6-3.9M2.5 2.5v3h3',
  shield:
    'M8 1.75 13.25 3.5v4.25c0 3.1-2.2 5.4-5.25 6.5-3.05-1.1-5.25-3.4-5.25-6.5V3.5L8 1.75ZM5.75 8l1.6 1.6 2.9-3.1',
  bolt: 'M8.75 1.75 3.5 9h4l-.75 5.25L12 7H8l.75-5.25Z',
  inbox: 'M2 9.5h3.5l1 1.75h3l1-1.75H14M2 9.5 4 3.5h8l2 6V13H2V9.5Z',
  sun: 'M8 10.75a2.75 2.75 0 1 0 0-5.5 2.75 2.75 0 0 0 0 5.5ZM8 1.5v1.25M8 13.25v1.25M14.5 8h-1.25M2.75 8H1.5M12.6 3.4l-.9.9M4.3 11.7l-.9.9M12.6 12.6l-.9-.9M4.3 4.3l-.9-.9',
  moon: 'M13.5 9.6A5.75 5.75 0 0 1 6.4 2.5a5.75 5.75 0 1 0 7.1 7.1Z',
  key: 'M10 9.5a3.5 3.5 0 1 0-3.4-2.7L2 11.4V14h2.6v-1.5h1.5V11h1.5l1-1a3.5 3.5 0 0 0 1.4-.5ZM10.75 5.25h.01',
  lock: 'M4 7.25h8v6.25H4zM5.75 7.25V5a2.25 2.25 0 0 1 4.5 0v2.25',
  external:
    'M9.5 2.5h4v4M13.5 2.5 7.5 8.5M11.5 9.5v3.25a.75.75 0 0 1-.75.75h-7.5a.75.75 0 0 1-.75-.75v-7.5c0-.41.34-.75.75-.75H6.5',
  clock: 'M8 14a6 6 0 1 0 0-12 6 6 0 0 0 0 12ZM8 4.75V8l2.25 1.5',
  trash: 'M2.75 4.25h10.5M6.25 4.25V2.75h3.5v1.5M4 4.25l.6 9h6.8l.6-9',
  menu: 'M2.5 4.5h11M2.5 8h11M2.5 11.5h11',
  fail: 'M8 14.25a6.25 6.25 0 1 0 0-12.5 6.25 6.25 0 0 0 0 12.5ZM5.75 5.75l4.5 4.5M10.25 5.75l-4.5 4.5',
  pass: 'M8 14.25a6.25 6.25 0 1 0 0-12.5 6.25 6.25 0 0 0 0 12.5ZM5.25 8.25l1.9 1.9 3.6-4',
  contrast: 'M8 13.5a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11Z',
} as const;

export type IconName = keyof typeof paths;

export function Icon({ name, size = 16 }: { readonly name: IconName; readonly size?: number }) {
  return (
    <svg
      className="icon"
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={paths[name]} />
      {name === 'contrast' && (
        <path d="M8 2.5v11a5.5 5.5 0 0 0 0-11Z" fill="currentColor" stroke="none" />
      )}
    </svg>
  );
}

/** The Hookscope mark: a captured request turning toward its destination. */
export function BrandMark({ size = 18 }: { readonly size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 18 18"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M5 2v8a4 4 0 0 0 4 4h6M12 11l3 3-3 3" />
    </svg>
  );
}
