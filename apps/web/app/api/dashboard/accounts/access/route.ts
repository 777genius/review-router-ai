import { handleAccountsAccessGet } from "../../../../../src/features/account-gateway/adapters/inbound-http/accounts-access-route";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

export const GET = handleAccountsAccessGet;
