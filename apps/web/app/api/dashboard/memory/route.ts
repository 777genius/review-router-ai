import {
  handleMemoryGet,
  handleMemoryPost,
} from "../../../../src/features/memory/adapters/inbound-http/memory-route";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export const GET = handleMemoryGet;
export const POST = handleMemoryPost;
