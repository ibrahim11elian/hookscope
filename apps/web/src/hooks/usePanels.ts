import { useCallback, useEffect, useState } from 'react';

export type PanelName = 'list' | 'delivery';
export type PanelState = Readonly<Record<PanelName, boolean>>;

const STORAGE_KEY = 'hookscope:panels';
const OPEN: PanelState = { list: true, delivery: true };

function read(): PanelState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === null) return OPEN;
    const value = JSON.parse(raw) as Partial<Record<PanelName, unknown>>;
    return { list: value.list !== false, delivery: value.delivery !== false };
  } catch {
    return OPEN;
  }
}

/**
 * Which workspace side panels are open. Remembered per browser so a collapsed panel stays collapsed
 * across requests and reloads; it only applies where both panels sit beside the request.
 */
export function usePanels(): {
  readonly panels: PanelState;
  readonly toggle: (name: PanelName) => void;
} {
  const [panels, setPanels] = useState<PanelState>(read);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(panels));
    } catch {
      // Storage can be full or blocked; the layout still works for this visit.
    }
  }, [panels]);

  const toggle = useCallback((name: PanelName) => {
    setPanels((current) => ({ ...current, [name]: !current[name] }));
  }, []);

  return { panels, toggle };
}
