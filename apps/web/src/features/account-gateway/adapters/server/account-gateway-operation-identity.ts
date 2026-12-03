import * as c from "@agent-teams/account-gateway/contracts";
import { createHash } from "node:crypto";
import { uuid } from "./account-gateway-operation-schema";

export const hash = (v: string) => createHash("sha256").update(v).digest("hex");

export function operationRef(owner: string, nonce: string) {
  // ALL intents share this namespace: reusing a nonce with changed intent conflicts at the gateway.
  return `rrc3_${hash(owner).slice(0, 48)}_${uuid.parse(nonce)}`;
}

export function accountGatewayWorkspaceOwnerRef(workspaceId: string) {
  return `rrw_${hash(`rr-workspace-owner-v1\0${workspaceId}`)}`;
}
export function accountGatewayUserOwnerRef(userId: string) {
  c.reference.parse(userId);
  return `rru_${hash(`rr-user-owner-v1\0${userId}`)}`;
}
