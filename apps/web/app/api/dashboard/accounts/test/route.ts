import {
  productionPersonalAccounts,
  createConnectionProbeHandler,
} from "../../../../../src/features/account-gateway/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 120;
export const POST = createConnectionProbeHandler(
  productionPersonalAccounts,
  process.env.REVIEW_ROUTER_PUBLIC_WEB_URL ??
    process.env.REVIEW_ROUTER_WEB_URL ??
    process.env.NEXTAUTH_URL,
);
