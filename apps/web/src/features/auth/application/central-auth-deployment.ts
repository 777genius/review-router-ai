import { createProductionCentralWebAuth } from "./central-production-composition";

/** Select only in an operator-approved deployment revision after R6 qualification. */
const selected = createProductionCentralWebAuth();
export const webAuth = selected;

let closing: Promise<void> | undefined;

/** Join the process-owned Identity HTTP authority during host shutdown. */
export function closeCentralWebAuth(): Promise<void> {
  closing ??= selected.close();
  return closing;
}

function requestClose(): void {
  void closeCentralWebAuth().catch(() => {
    process.stderr.write('{"webCentralAuth":"shutdown-failure"}\n');
  });
}

process.once("SIGTERM", requestClose);
process.once("SIGINT", requestClose);
