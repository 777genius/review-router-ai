import { handleAccountsAccessGet } from "../../../../../src/features/account-gateway/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

export const GET = handleAccountsAccessGet;
