"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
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

type SupplyPlanLeaveGate = {
  dirty: boolean;
  flush: () => Promise<boolean>;
};

/** AppShell 등 Provider 밖에서도 dirty·flush를 볼 수 있게 둔다. */
let leaveGate: SupplyPlanLeaveGate = {
  dirty: false,
  flush: async () => true,
};

export function getSupplyPlanLeaveGate(): SupplyPlanLeaveGate {
  return leaveGate;
}

/** 미반영 공급 계획이 있으면 저장한 뒤 true. 실패·취소면 false. */
export async function ensureSupplyPlanSaved(): Promise<boolean> {
  if (!leaveGate.dirty) return true;
  return leaveGate.flush();
}

const SupplyPlanSyncContext = createContext<SupplyPlanSyncApi | null>(null);

export function SupplyPlanSyncProvider({ children }: { children: ReactNode }) {
  const [dirty, setDirtyState] = useState(false);
  const [pending, setPending] = useState(false);
  const flushRef = useRef<(() => Promise<boolean>) | null>(null);
  const dirtyRef = useRef(false);

  const setDirty = useCallback((value: boolean) => {
    dirtyRef.current = value;
    setDirtyState(value);
    leaveGate = { ...leaveGate, dirty: value };
  }, []);

  const registerFlush = useCallback((fn: (() => Promise<boolean>) | null) => {
    flushRef.current = fn;
    leaveGate = {
      dirty: dirtyRef.current,
      flush: async () => {
        if (!dirtyRef.current) return true;
        if (!flushRef.current) return true;
        return flushRef.current();
      },
    };
  }, []);

  const flush = useCallback(async () => {
    if (!flushRef.current) return true;
    return flushRef.current();
  }, []);

  useEffect(() => {
    leaveGate = {
      dirty,
      flush: async () => {
        if (!dirtyRef.current) return true;
        if (!flushRef.current) return true;
        return flushRef.current();
      },
    };
    return () => {
      leaveGate = { dirty: false, flush: async () => true };
    };
  }, [dirty]);

  useEffect(() => {
    function onBeforeUnload(event: BeforeUnloadEvent) {
      if (!dirtyRef.current) return;
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, []);

  const value = useMemo(
    () => ({ dirty, pending, setDirty, setPending, registerFlush, flush }),
    [dirty, pending, setDirty, registerFlush, flush],
  );

  return <SupplyPlanSyncContext.Provider value={value}>{children}</SupplyPlanSyncContext.Provider>;
}

export function useSupplyPlanSync() {
  return useContext(SupplyPlanSyncContext);
}
