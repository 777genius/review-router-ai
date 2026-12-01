import { afterEach, describe, expect, it, vi } from "vitest";
import { warmNextClientScripts } from "./accounts-reference-e2e/src/warm-next-client-scripts.ts";

const appUrl = "http://127.0.0.1:43121";
const bootstrap =
  '<script src="/_next/static/chunks/main-app.js?v=1795991114777"></script>' +
  '<script src="/_next/static/chunks/app-pages-internals.js"></script>' +
  '<script src="/_next/static/chunks/polyfills.js"></script>' +
  '<script src="/_next/static/chunks/webpack.js?v=1795991114777"></script>';

function frame(payload: string): string {
  return `<script>self.__next_f.push(${JSON.stringify([1, payload])})</script>`;
}

// These row IDs and chunk paths reproduce the failed fixture's captured HTML.
// The route chunks appear inside Flight, without corresponding <script src>.
const capturedFlight =
  '10f:"static/chunks/app/layout.js"\n' +
  '110:I["$10e",["app/layout","$10f"],"PrimaryNav"]\n' +
  '123:"static/chunks/app/dashboard/(workspace)/setup/page.js"\n' +
  '125:I["$121",["$122","$123"],"NavigationFeedbackProvider"]\n' +
  '126:"static/chunks/app-pages-internals.js"\n' +
  '127:"https://github.com/fixture-viewer"\n';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Next client script fixture warmup", () => {
  it("drains the captured Flight route chunks and preserves bootstrap queries", async () => {
    const fetchScript = vi.fn<typeof fetch>(
      async () => new Response("fixture script"),
    );
    vi.stubGlobal("fetch", fetchScript);
    const signal = new AbortController().signal;
    const warmed = new Set<string>();
    // Splitting inside the route token verifies frame reassembly as well as
    // the nested JSON escaping emitted by self.__next_f.push.
    const split = capturedFlight.indexOf("setup/page.js") + 4;
    const html =
      bootstrap +
      frame(capturedFlight.slice(0, split)) +
      frame(capturedFlight.slice(split));
    await warmNextClientScripts(html, appUrl, signal, warmed);
    const expected = [
      "/_next/static/chunks/main-app.js?v=1795991114777",
      "/_next/static/chunks/app-pages-internals.js",
      "/_next/static/chunks/polyfills.js",
      "/_next/static/chunks/webpack.js?v=1795991114777",
      "/_next/static/chunks/app/layout.js",
      "/_next/static/chunks/app/dashboard/(workspace)/setup/page.js",
    ].map((path) => new URL(path, appUrl).href);
    expect(fetchScript.mock.calls.map(([url]) => String(url))).toEqual(
      expected,
    );
    for (const [, options] of fetchScript.mock.calls)
      expect(options).toEqual({ redirect: "error", signal });
    expect([...warmed]).toEqual(expected);
    await warmNextClientScripts(html, appUrl, signal, warmed);
    expect(fetchScript).toHaveBeenCalledTimes(expected.length);
  });

  it("waits for each response body before recording it or fetching the next chunk", async () => {
    let releaseBody!: () => void;
    const body = new Promise<ArrayBuffer>((resolve) => {
      releaseBody = () => resolve(new ArrayBuffer(0));
    });
    let bodyStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      bodyStarted = resolve;
    });
    const fetchScript = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        arrayBuffer: () => {
          bodyStarted();
          return body;
        },
      })
      .mockResolvedValue(new Response("fixture script"));
    vi.stubGlobal("fetch", fetchScript);
    const warmed = new Set<string>();
    const pending = warmNextClientScripts(
      '<script src="/_next/static/chunks/main-app.js"></script>' +
        frame('123:"static/chunks/app/dashboard/(workspace)/setup/page.js"\n'),
      appUrl,
      new AbortController().signal,
      warmed,
    );
    await started;
    expect(fetchScript).toHaveBeenCalledTimes(1);
    expect(warmed.size).toBe(0);
    releaseBody();
    await pending;
    expect(fetchScript).toHaveBeenCalledTimes(2);
    expect(warmed.size).toBe(2);
  });

  it.each([
    ["external Flight", "https://example.invalid/_next/static/chunks/app.js"],
    [
      "protocol-relative Flight",
      "//example.invalid/_next/static/chunks/app.js",
    ],
    ["plain traversal", "static/chunks/../../api/unsafe.js"],
    ["encoded traversal", "static/chunks/%2e%2e/unsafe.js"],
    ["double encoding", "static/chunks/%252e%252e/unsafe.js"],
    ["encoded separator", "static/chunks/app%2f..%2funsafe.js"],
    ["encoded backslash", "static/chunks/app%5c..%5cunsafe.js"],
    ["literal backslash", "static/chunks/app\\..\\unsafe.js"],
    ["Flight query", "static/chunks/app.js?redirect=outside"],
    ["Flight fragment", "static/chunks/app.js#outside"],
    [
      "credential-bearing URL",
      "http://user:password@127.0.0.1:43121/_next/static/chunks/app.js",
    ],
  ])("rejects %s before any HTTP request", async (_label, source) => {
    const fetchScript = vi.fn();
    vi.stubGlobal("fetch", fetchScript);
    await expect(
      warmNextClientScripts(
        bootstrap + frame(`123:${JSON.stringify(source)}\n`),
        appUrl,
        new AbortController().signal,
        new Set<string>(),
      ),
    ).rejects.toThrow("accounts_reference_e2e_client_script_outside_fixture");
    expect(fetchScript).not.toHaveBeenCalled();
  });

  it.each([
    '<script src="https://example.invalid/_next/static/chunks/app.js"></script>',
    '<script src="/_next/static/chunks/../app.js"></script>',
    bootstrap + "<script>self.__next_f.push([1,notJson])</script>",
  ])(
    "rejects invalid literal or Flight input before fetching",
    async (html) => {
      const fetchScript = vi.fn();
      vi.stubGlobal("fetch", fetchScript);
      await expect(
        warmNextClientScripts(
          html,
          appUrl,
          new AbortController().signal,
          new Set<string>(),
        ),
      ).rejects.toThrow();
      expect(fetchScript).not.toHaveBeenCalled();
    },
  );
});
