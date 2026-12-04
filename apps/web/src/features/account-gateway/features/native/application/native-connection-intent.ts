import type { NativeConnectionSelection } from "../../../../provider-catalog/public";

export type AccountNativeConnectionIntent = {
  nonce: string;
  connection: NativeConnectionSelection;
  label?: string;
  existing?: {
    connectionId: string;
    gatewayRevision: number;
    mirrorRevision: number;
  };
};
