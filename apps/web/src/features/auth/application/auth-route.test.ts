import type { NextAuthOptions } from "next-auth";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { handleAuthRoute } from "./auth-route";

const native = vi.hoisted(() => ({ route: vi.fn() }));
vi.mock("next-auth", () => ({ default: native.route }));

const request = () =>
  new NextRequest("https://reviewrouter.example.test/api/auth/signout", {
    method: "POST",
  });
const context = () => ({ params: Promise.resolve({ nextauth: ["signout"] }) });
const success = () =>
  Response.json(
    { url: "https://reviewrouter.example.test/" },
    {
      headers: {
        "Set-Cookie": "next-auth.session-token=; Max-Age=0; Path=/; HttpOnly",
      },
    },
  );

beforeEach(() => {
  vi.clearAllMocks();
});

describe("request-owned NextAuth sign-out boundary", () => {
  it("suppresses nominal success and session-cookie deletion after consent cancellation fails", async () => {
    const cancel = vi
      .fn()
      .mockRejectedValue(new Error("private database detail"));
    const options: NextAuthOptions = {
      providers: [],
      events: { signOut: cancel },
    };
    native.route.mockImplementation(
      async (_request, _context, owned: NextAuthOptions) => {
        await owned.events?.signOut?.({
          token: { scmSessionId: "original" },
          session: { expires: "2026-12-01T00:00:00.000Z" },
        });
        return success();
      },
    );
    const response = await handleAuthRoute(request(), context(), options);
    expect(response.status).toBe(503);
    expect(response.headers.has("set-cookie")).toBe(false);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ error: "sign_out_unavailable" });
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(options.events?.signOut).toBe(cancel);
  });

  it("retains the native refusal when CSRF admission never invokes the sign-out event", async () => {
    const cancel = vi.fn();
    const refusal = new Response(null, { status: 400 });
    native.route.mockResolvedValue(refusal);
    const response = await handleAuthRoute(request(), context(), {
      providers: [],
      events: { signOut: cancel },
    });
    expect(response).toBe(refusal);
    expect(cancel).not.toHaveBeenCalled();
  });

  it("keeps concurrent request failures independent and waits for cancellation before success", async () => {
    let release!: () => void;
    const cancel = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            release = resolve;
          }),
      )
      .mockRejectedValueOnce(new Error("unavailable"));
    native.route.mockImplementation(
      async (_request, _context, owned: NextAuthOptions) => {
        await owned.events?.signOut?.({
          token: { scmSessionId: "original" },
          session: { expires: "2026-12-01T00:00:00.000Z" },
        });
        return success();
      },
    );
    const options: NextAuthOptions = {
      providers: [],
      events: { signOut: cancel },
    };
    let completed = false;
    const first = handleAuthRoute(request(), context(), options).then(
      (response) => {
        completed = true;
        return response;
      },
    );
    expect((await handleAuthRoute(request(), context(), options)).status).toBe(
      503,
    );
    expect(completed).toBe(false);
    release();
    const response = await first;
    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
  });
});
