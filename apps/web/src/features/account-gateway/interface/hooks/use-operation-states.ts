"use client";

import {
  useCallback,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import type { AccountOperationView } from "../../application/account-views";
import { savedStartTimes } from "../state/account-gateway-operation-state";

export function useOperationStates(
  startTimesKey: string,
  setStartTimes: Dispatch<SetStateAction<Record<string, number>>>,
) {
  const [operationStates, setOperationStates] = useState<
    Record<string, AccountOperationView["state"]>
  >({});
  const reportState = useCallback(
    (nonce: string, state: AccountOperationView["state"]) =>
      setOperationStates((previous) =>
        previous[nonce] === state ? previous : { ...previous, [nonce]: state },
      ),
    [],
  );
  const readStartTimes = useCallback(
    (saved: readonly string[]) => {
      try {
        setStartTimes(savedStartTimes(startTimesKey, saved));
      } catch {
        // Without a start time a request counts as old.
      }
    },
    [startTimesKey, setStartTimes],
  );
  return { operationStates, reportState, readStartTimes };
}
