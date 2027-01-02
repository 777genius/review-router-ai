// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GitLabPersonalAppForm } from "./gitlab-personal-app-form";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
describe("temporary personal access token form", () => {
  it("clears the PAT immediately after submitting, including a lost response, and never renders it in the error", async () => {
    let fail: (reason: Error) => void = () => {};
    const fetch = vi.fn(
      () =>
        new Promise((_resolve, reject) => {
          fail = reject;
        }),
    );
    vi.stubGlobal("fetch", fetch);
    render(<GitLabPersonalAppForm baseUrl="https://gitlab.example.test" />);
    const input = screen.getByLabelText(
      "Temporary personal access token",
    ) as HTMLInputElement;
    fireEvent.change(input, {
      target: { value: "TEST-disposable-personal-token" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create application" }));
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(input.value).toBe("");
    expect(
      (
        fetch.mock.calls[0] as unknown as [string, RequestInit]
      )[1].body?.toString(),
    ).toContain("token=TEST-disposable-personal-token");
    fail(new Error("synthetic response loss"));
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toContain(
        "Check previous registration",
      ),
    );
    expect(screen.getByRole("status").textContent).not.toContain(
      "TEST-disposable-personal-token",
    );
    expect(input.value).toBe("");
  });
  it("submits explicit read-only reconciliation using a fresh token", () => {
    const fetch = vi.fn(() => new Promise(() => {}));
    vi.stubGlobal("fetch", fetch);
    render(<GitLabPersonalAppForm baseUrl="https://gitlab.example.test" />);
    fireEvent.change(screen.getByLabelText("Temporary personal access token"), {
      target: { value: "TEST-disposable-personal-token" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Check previous registration" }),
    );
    expect(
      (
        fetch.mock.calls[0] as unknown as [string, RequestInit]
      )[1].body?.toString(),
    ).toContain("registration=reconcile");
  });

  it("submits the manually selected client only for recovery and clears both fields", () => {
    const fetch = vi.fn(() => new Promise(() => {}));
    vi.stubGlobal("fetch", fetch);
    render(
      <GitLabPersonalAppForm
        baseUrl="https://gitlab.example.test"
        allowCreate={false}
      />,
    );
    const token = screen.getByLabelText(
      "Temporary personal access token",
    ) as HTMLInputElement;
    expect(token.form?.method).toBe("post");
    const client = screen.getByLabelText(
      /Recovery Application ID/u,
    ) as HTMLInputElement;
    fireEvent.change(token, {
      target: { value: "TEST-disposable-personal-token" },
    });
    fireEvent.change(client, { target: { value: "TEST-replacement" } });
    fireEvent.submit(token.form!);
    const body = (fetch.mock.calls[0] as unknown as [string, RequestInit])[1]
      .body as URLSearchParams;
    expect(body.get("registration")).toBe("reconcile");
    expect(body.get("recoveryClientId")).toBe("TEST-replacement");
    expect(token.value).toBe("");
    expect(client.value).toBe("");
  });
});
