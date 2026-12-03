import { handleAccountsLimitsGet } from "../../../../../src/features/account-gateway/adapters/inbound-http/accounts-limits-route";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

export const GET = handleAccountsLimitsGet;
