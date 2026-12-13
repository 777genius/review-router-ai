"use client";

import { usePrivateQueryScope } from "../../../workspace-access/ui";
import {
  isPrMonitorAccessFailure,
  isPrMonitorScopeMismatch,
} from "../../adapters/outbound-http/pr-monitor-api";
import {
  PrMonitorInstanceView,
  type PrMonitorViewProps,
} from "./monitor/pr-monitor-instance-view";

export type { PrMonitorViewProps } from "./monitor/pr-monitor-instance-view";

export function PrMonitorView(props: PrMonitorViewProps) {
  return (
    <PrMonitorInstance
      key={JSON.stringify([props.actorId, props.workspaceId, props.seedId])}
      {...props}
    />
  );
}

/** Bind the existing workspace cache authority at the Web feature boundary. */
function PrMonitorInstance(props: PrMonitorViewProps) {
  const access = usePrivateQueryScope(
    {
      namespace: "pr-monitor",
      actorId: props.actorId,
      workspaceId: props.workspaceId,
      seedId: props.seedId,
    },
    isPrMonitorAccessFailure,
    isPrMonitorScopeMismatch,
  );
  return <PrMonitorInstanceView {...props} access={access} />;
}
