import { useCallback, useLayoutEffect, useRef } from 'react';

/** A callback with a fixed identity that always runs the latest render's function, so memoized children can skip renders. */
export function useStableCallback<A extends unknown[], R>(callback: (...args: A) => R): (...args: A) => R {
  const latest = useRef(callback);
  useLayoutEffect(() => { latest.current = callback; });
  return useCallback((...args: A) => latest.current(...args), []);
}
