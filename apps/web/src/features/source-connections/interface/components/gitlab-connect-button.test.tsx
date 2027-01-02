// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { GitLabConnectButton } from "./gitlab-connect-button";

afterEach(() => {
  cleanup();
});

describe("GitLabConnectButton", () => {
  it("links to the repositories page where the GitLab account is connected", () => {
    render(<GitLabConnectButton />);

    const link = screen.getByRole("link", { name: /Connect GitLab/i });

    expect(link.getAttribute("href")).toBe(
      "/account/repositories?source=gitlab",
    );
    expect(screen.queryByText("In development")).toBeNull();
  });
});
