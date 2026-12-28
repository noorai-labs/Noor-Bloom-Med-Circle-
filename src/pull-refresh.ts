import { useEffect, useRef, useState } from "react";

/** Runs one pull at a time. A load fails by throwing, or by giving false (alone or in a list). */
export function usePullRefresh(
  load: (() => Promise<unknown>) | undefined,
  onFail: () => void,
) {
  const [refreshing, setRefreshing] = useState(false);
  const busy = useRef(false);
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);
  async function pull() {
    if (!load || busy.current) return;
    busy.current = true;
    setRefreshing(true);
    // React would merge an instant on and off, and the native spinner would never hear "off".
    const shown = new Promise((resolve) => setTimeout(resolve, 400));
    let failed = false;
    try {
      failed = [await load()].flat().includes(false);
    } catch {
      failed = true;
    }
    await shown;
    busy.current = false;
    if (!open.current) return;
    setRefreshing(false);
    if (failed) onFail();
  }
  return { refreshing, pull };
}
