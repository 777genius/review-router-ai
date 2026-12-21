"use client";

import {
  useCallback,
  useEffect,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import {
  announceOperationsChanged,
  operationsChangedEvent,
  savedConnectWorkspaces,
  savedNonces,
  savedReconnectTargets,
  savedStartTimes,
} from "../state/account-gateway-operation-state";
import {
  readSignInRecoveries,
  removeSignInRecovery,
  saveSignInRecovery,
  type SignInRecovery,
} from "../state/account-signin-recovery";

export type RestoredSignIn = {
  nonce: string;
  nonces: string[];
  workspaces: Record<string, string>;
  targets: Record<string, string>;
  times: Record<string, number>;
};

/** Locators survive a closed tab; recovery always needs an explicit gesture. */
export function useSignInRecovery(
  scope: string,
  storageKey: string,
  update: {
    setNonces: Dispatch<SetStateAction<string[]>>;
    setActiveNonce: Dispatch<SetStateAction<string | null>>;
    setWorkspaces: Dispatch<SetStateAction<Record<string, string>>>;
    setTargets: Dispatch<SetStateAction<Record<string, string>>>;
    setTimes: Dispatch<SetStateAction<Record<string, number>>>;
    setMessage: Dispatch<SetStateAction<string>>;
  },
) {
  const recoveredKey = `${storageKey}:recovered`;
  const [recoveries, setRecoveries] = useState<SignInRecovery[]>([]);
  const [recoveredNonces, setRecoveredNonces] = useState<string[]>([]);
  const readRecoveries = useCallback(() => {
    try {
      setRecoveries(readSignInRecoveries(scope));
    } catch {
      setRecoveries([]);
    }
  }, [scope]);
  useEffect(() => {
    readRecoveries();
    window.addEventListener("storage", readRecoveries);
    return () => window.removeEventListener("storage", readRecoveries);
  }, [readRecoveries]);
  const readRecovered = useCallback(() => {
    try {
      const active = savedNonces(storageKey);
      setRecoveredNonces(
        savedNonces(recoveredKey).filter((id) => active.includes(id)),
      );
    } catch {
      setRecoveredNonces([]);
    }
  }, [recoveredKey, storageKey]);
  useEffect(() => {
    readRecovered();
    const sync = (event: Event) => {
      if ((event as CustomEvent<string>).detail === storageKey) readRecovered();
    };
    window.addEventListener(operationsChangedEvent, sync);
    return () => window.removeEventListener(operationsChangedEvent, sync);
  }, [readRecovered, storageKey]);

  function remember(
    nonce: string,
    startedAt: number,
    workspaceId?: string,
    connectionId?: string,
  ) {
    try {
      saveSignInRecovery(scope, {
        nonce,
        startedAt,
        ...(workspaceId ? { workspaceId } : {}),
        ...(connectionId ? { connectionId } : {}),
      });
      readRecoveries();
    } catch {
      // Same-tab status still works if persistent storage is unavailable.
    }
  }
  function forget(nonce: string) {
    try {
      removeSignInRecovery(scope, nonce);
      readRecoveries();
    } catch {
      // An unavailable persistent store cannot change server state.
    }
    try {
      const remaining = savedNonces(recoveredKey).filter((id) => id !== nonce);
      sessionStorage.setItem(recoveredKey, JSON.stringify(remaining));
      setRecoveredNonces(remaining);
    } catch {
      // A stale marker cannot authorize an operation.
    }
  }
  function restore(
    record: SignInRecovery,
  ): RestoredSignIn | "full" | undefined {
    const current = readSignInRecoveries(scope).find(
      (candidate) => candidate.nonce === record.nonce,
    );
    if (!current) {
      readRecoveries();
      return undefined;
    }
    const previous = savedNonces(storageKey);
    if (!previous.includes(current.nonce) && previous.length >= 8)
      return "full";
    const nonces = [...new Set([...previous, current.nonce])];
    const workspaceKey = `${storageKey}:connect-workspaces`;
    const targetKey = `${storageKey}:reconnect-targets`;
    const timeKey = `${storageKey}:started`;
    const workspaces = savedConnectWorkspaces(workspaceKey, nonces);
    if (current.workspaceId) workspaces[current.nonce] = current.workspaceId;
    sessionStorage.setItem(workspaceKey, JSON.stringify(workspaces));
    const targets = savedReconnectTargets(targetKey, nonces);
    if (current.connectionId) targets[current.nonce] = current.connectionId;
    sessionStorage.setItem(targetKey, JSON.stringify(targets));
    const times = savedStartTimes(timeKey, nonces);
    times[current.nonce] = current.startedAt;
    sessionStorage.setItem(timeKey, JSON.stringify(times));
    let recovered: string[] = [];
    try {
      recovered = savedNonces(recoveredKey).filter((id) => nonces.includes(id));
    } catch {
      // A damaged optional marker never changes the original operation.
    }
    recovered = [...new Set([...recovered, current.nonce])];
    sessionStorage.setItem(recoveredKey, JSON.stringify(recovered));
    // Publish the nonce last; partial metadata cannot trigger a read.
    sessionStorage.setItem(storageKey, JSON.stringify(nonces));
    setRecoveredNonces(recovered);
    announceOperationsChanged(storageKey);
    return { nonce: current.nonce, nonces, workspaces, targets, times };
  }
  function recover(record: SignInRecovery) {
    try {
      const result = restore(record);
      if (result === "full")
        return update.setMessage(
          "Hide an old connection status before checking another.",
        );
      if (!result) return;
      update.setWorkspaces(result.workspaces);
      update.setTargets(result.targets);
      update.setTimes(result.times);
      update.setNonces(result.nonces);
      update.setActiveNonce(result.nonce);
      update.setMessage("");
    } catch {
      update.setMessage(
        "Could not restore the previous connection status in this tab.",
      );
    }
  }
  return {
    recoveries,
    recoveredNonces,
    readRecoveries,
    remember,
    forget,
    recover,
  };
}
