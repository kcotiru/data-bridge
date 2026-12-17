import { useCallback, useEffect, useRef, useState } from "react";

/** Runs `fn` after the next commit: focus moves that need the re-rendered rows (move, remove, discard, step change). */
export function useAfterRender() {
  const queue = useRef<(() => void) | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const fn = queue.current;
    queue.current = null;
    fn?.();
  }, [tick]);
  return useCallback((fn: () => void) => {
    queue.current = fn;
    setTick((t) => t + 1);
  }, []);
}
