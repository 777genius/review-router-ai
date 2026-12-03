import {
  handleContextToolsGet,
  handleContextToolsPost,
} from "../../../../src/features/context-tools/adapters/inbound-http/context-tools-route";

export const dynamic = "force-dynamic";

export const GET = handleContextToolsGet;
export const POST = handleContextToolsPost;
