import { readBoundedRequestJson } from "../../../../platform/http-guards/bounded-request-body";
import { NextResponse } from "next/server";
import {
  codexRotatingSetupLedger,
  codexRotatingSetupLedgerHttpError,
} from "../server/codex-rotating-setup-ledger";

export async function handleSetupDispatchOutcomePost(
  request: Request,
): Promise<NextResponse> {
  try {
    return NextResponse.json(
      await codexRotatingSetupLedger.recordOutcome(
        await readBoundedRequestJson(request, 32_768),
      ),
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    const mapped = codexRotatingSetupLedgerHttpError(error);
    return NextResponse.json(
      { error: mapped.error },
      {
        status: mapped.status,
        headers: { "Cache-Control": "no-store" },
      },
    );
  }
}
