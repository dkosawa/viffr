import { createContext, useContext, useLayoutEffect } from 'react';
import { useStableCallback } from './useStableCallback.ts';

export interface WindowCloseAction {
  label: string;
  title: string;
  disabled: boolean;
  onClose: () => void;
}
export const WindowCloseContext = createContext<((action: WindowCloseAction | null) => void) | null>(null);

/** App-owned close behavior stays with its live content, including input queues and failures. */
export function useWindowCloseAction({ label, title, disabled, onClose }: WindowCloseAction) {
  const register = useContext(WindowCloseContext);
  const close = useStableCallback(onClose);
  useLayoutEffect(() => {
    register?.({ label, title, disabled, onClose: close });
    return () => register?.(null);
  }, [register, label, title, disabled, close]);
}
