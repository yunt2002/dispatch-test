"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

type SupplyPlanSyncApi = {
  dirty: boolean;
  pending: boolean;
  setDirty: (value: boolean) => void;
  setPending: (value: boolean) => void;
  registerFlush: (fn: (() => Promise<boolean>) | null) => void;
  flush: () => Promise<boolean>;
};

const SupplyPlanSyncContext = createContext<SupplyPlanSyncApi | null>(null);

export function SupplyPlanSyncProvider({ children }: { children: ReactNode }) {
  const [dirty, setDirty] = useState(false);
  const [pending, setPending] = useState(false);
  const flushRef = useRef<(() => Promise<boolean>) | null>(null);

  const registerFlush = useCallback((fn: (() => Promise<boolean>) | null) => {
    flushRef.current = fn;
  }, []);

  const flush = useCallback(async () => {
    if (!flushRef.current) return true;
    return flushRef.current();
  }, []);

  const value = useMemo(
    () => ({ dirty, pending, setDirty, setPending, registerFlush, flush }),
    [dirty, pending, registerFlush, flush],
  );

  return <SupplyPlanSyncContext.Provider value={value}>{children}</SupplyPlanSyncContext.Provider>;
}

export function useSupplyPlanSync() {
  return useContext(SupplyPlanSyncContext);
}
