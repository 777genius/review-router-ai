import {
  handleGet,
  handlePost,
} from "../../../../src/features/context-tools/adapters/inbound-http/context-tools-route";

export const dynamic = "force-dynamic";

export const GET = handleGet;
export const POST = handlePost;
