// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ save: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}));
vi.mock("../../adapters/actions/review-pause-actions", () => ({
  saveReviewPauseClientAction: mocks.save,
}));
import { ReviewPauseControl } from "./review-pause-control";

beforeEach(() => {
  vi.useFakeTimers();
  mocks.save.mockReset();
  mocks.refresh.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("coalesces rapid toggles and serializes changes made during a save", async () => {
  let finish!: (value: { params: Record<string, string> }) => void;
  mocks.save
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    )
    .mockResolvedValueOnce({ params: {} });
  render(
    <ReviewPauseControl
      workspaceId="w"
      repositoryId="r"
      revision="7"
      paused={false}
      canEdit
    />,
  );
  const checkbox = screen.getByRole("checkbox", {
    name: /Pause reviews for this repository/,
  });
  fireEvent.click(checkbox);
  fireEvent.click(checkbox);
  fireEvent.click(checkbox);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(400);
  });
  expect(mocks.save).toHaveBeenCalledTimes(1);
  expect((mocks.save.mock.calls[0]![0] as FormData).get("reviewsPaused")).toBe(
    "on",
  );
  expect(
    (mocks.save.mock.calls[0]![0] as FormData).get("expectedVersion"),
  ).toBe("7");
  fireEvent.click(checkbox);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(400);
  });
  expect(mocks.save).toHaveBeenCalledTimes(1);
  await act(async () => {
    finish({ params: { version: "8" } });
  });
  expect(mocks.save).toHaveBeenCalledTimes(2);
  expect(
    (mocks.save.mock.calls[1]![0] as FormData).get("expectedVersion"),
  ).toBe("8");
  expect(
    (mocks.save.mock.calls[1]![0] as FormData).get("reviewsPaused"),
  ).toBeNull();
  expect((checkbox as HTMLInputElement).checked).toBe(false);
});

it("does not claim a failed save had no effect", async () => {
  mocks.save.mockResolvedValue({ params: { error: "not_authorized" } });
  render(<ReviewPauseControl workspaceId="w" paused={false} canEdit />);
  const checkbox = screen.getByRole("checkbox", {
    name: /Pause reviews/,
  }) as HTMLInputElement;
  fireEvent.click(checkbox);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(400);
  });
  expect(checkbox.checked).toBe(true);
  expect(checkbox.disabled).toBe(true);
  expect(screen.getByRole("status").textContent).toContain("Could not confirm");
});

it("does not send a queued change after an unconfirmed save", async () => {
  let reject!: (error: Error) => void;
  mocks.save.mockImplementationOnce(
    () =>
      new Promise((_resolve, fail) => {
        reject = fail;
      }),
  );
  render(<ReviewPauseControl workspaceId="w" paused={false} canEdit />);
  const checkbox = screen.getByRole("checkbox", {
    name: /Pause reviews/,
  }) as HTMLInputElement;
  fireEvent.click(checkbox);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(400);
  });
  fireEvent.click(checkbox);
  await act(async () => {
    reject(new Error("transport"));
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(400);
  });
  expect(mocks.save).toHaveBeenCalledTimes(1);
  expect(checkbox.disabled).toBe(true);
  expect(screen.getByRole("status").textContent).toContain("Could not confirm");
});

it("does not retry an unconfirmed queued save when its debounce timer fires", async () => {
  let finish!: (value: { params: Record<string, string> }) => void;
  mocks.save
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    )
    .mockRejectedValueOnce(new Error("transport"));
  render(<ReviewPauseControl workspaceId="w" paused={false} canEdit />);
  const checkbox = screen.getByRole("checkbox", { name: /Pause reviews/ });
  fireEvent.click(checkbox);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(400);
  });
  fireEvent.click(checkbox);
  await act(async () => {
    finish({ params: {} });
  });
  expect(mocks.save).toHaveBeenCalledTimes(2);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(400);
  });
  expect(mocks.save).toHaveBeenCalledTimes(2);
  expect(screen.getByRole("status").textContent).toContain("Could not confirm");
});

it("refreshes the destination after a pending change is saved on unmount", async () => {
  mocks.save.mockResolvedValueOnce({ params: {} });
  const view = render(
    <ReviewPauseControl workspaceId="w" paused={false} canEdit />,
  );
  fireEvent.click(screen.getByRole("checkbox", { name: /Pause reviews/ }));
  await act(async () => view.unmount());
  expect(mocks.save).toHaveBeenCalledTimes(1);
  expect(mocks.refresh).toHaveBeenCalledTimes(1);
});

it("saves the last choice against a server value that arrived during its debounce", async () => {
  const view = render(
    <ReviewPauseControl workspaceId="w" paused={false} canEdit />,
  );
  const checkbox = screen.getByRole("checkbox", {
    name: /Pause reviews/,
  }) as HTMLInputElement;
  mocks.save.mockResolvedValueOnce({ params: {} });
  fireEvent.click(checkbox);
  view.rerender(<ReviewPauseControl workspaceId="w" paused canEdit />);
  fireEvent.click(checkbox);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(400);
  });
  expect(mocks.save).toHaveBeenCalledTimes(1);
  expect(
    (mocks.save.mock.calls[0]![0] as FormData).get("reviewsPaused"),
  ).toBeNull();
  expect(checkbox.checked).toBe(false);
  expect(screen.queryByRole("status")).toBeNull();
});
