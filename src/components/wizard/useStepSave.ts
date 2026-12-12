"use client";

import { useEffect, useRef } from "react";

export type RegisterStepSave = (save: (() => Promise<void>) | null) => void;

export function useStepSave<T>(
  read: () => T,
  initial: T,
  persist: (values: T, previous: T) => Promise<T | void>,
  register?: RegisterStepSave,
) {
  const savedRef = useRef<{ values: T; snapshot: string } | null>(null);
  const saved = savedRef.current ??= { values: initial, snapshot: JSON.stringify(initial) };
  const latest = useRef({ read, persist });
  latest.current = { read, persist };
  const inFlight = useRef<Promise<void> | null>(null);

  async function saveLatest() {
    while (true) {
      const values = latest.current.read();
      const snapshot = JSON.stringify(values);
      if (snapshot === saved.snapshot) return;
      const persisted = await latest.current.persist(values, saved.values);
      saved.values = persisted ?? values;
      saved.snapshot = persisted === undefined ? snapshot : JSON.stringify(persisted);
    }
  }

  function save() {
    inFlight.current ??= saveLatest().finally(() => { inFlight.current = null; });
    return inFlight.current;
  }
  useEffect(() => {
    register?.(save);
    return () => register?.(null);
  }, [register]);
  return save;
}
