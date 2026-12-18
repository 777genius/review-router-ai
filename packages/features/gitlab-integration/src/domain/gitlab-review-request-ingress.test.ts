import { describe, expect, it } from "vitest";
import { gitLabReviewRequestHint } from "./gitlab-review-request-ingress";

const head = "a".repeat(40);
const event = {
  object_kind: "merge_request",
  project: { id: 42 },
  object_attributes: {
    iid: 7,
    source_project_id: 42,
    target_project_id: 42,
    action: "open",
    draft: false,
    last_commit: { id: head },
  },
};
const update = (mr: Record<string, unknown>, changes: object = {}) => ({
  ...event,
  object_attributes: { ...event.object_attributes, action: "update", ...mr },
  changes,
});

describe("GitLab merge request review hints", () => {
  it.each(["open", "reopen"])("requests a review on %s", (action) => {
    expect(
      gitLabReviewRequestHint({
        ...event,
        object_attributes: { ...event.object_attributes, action },
      }),
    ).toEqual({
      command: "request",
      projectId: "42",
      mergeRequestIid: 7,
      trigger: "opened",
      expectedHeadSha: head,
      draftAtIngress: false,
    });
  });
  it("distinguishes source pushes, target changes and draft transitions", () => {
    expect(
      gitLabReviewRequestHint(update({ oldrev: "b".repeat(40) })),
    ).toMatchObject({ trigger: "synchronize" });
    expect(
      gitLabReviewRequestHint(
        update({}, { target_branch: { previous: "main", current: "release" } }),
      ),
    ).toMatchObject({ trigger: "target_changed" });
    expect(
      gitLabReviewRequestHint(
        update({}, { draft: { previous: true, current: false } }),
      ),
    ).toMatchObject({ trigger: "ready" });
    expect(
      gitLabReviewRequestHint(
        update({ draft: true }, { draft: { previous: false, current: true } }),
      ),
    ).toEqual({
      command: "cancel",
      projectId: "42",
      mergeRequestIid: 7,
      trigger: "draft",
    });
  });
  it.each(["close", "merge"])("requests cancellation for %s", (action) => {
    expect(
      gitLabReviewRequestHint({
        ...event,
        object_attributes: { ...event.object_attributes, action },
      }),
    ).toMatchObject({ command: "cancel", trigger: "closed" });
  });
  it("ignores approvals, unrelated edits and fork MRs", () => {
    expect(
      gitLabReviewRequestHint(
        update({}, { title: { previous: "a", current: "b" } }),
      ),
    ).toBeNull();
    expect(
      gitLabReviewRequestHint({
        ...event,
        object_attributes: { ...event.object_attributes, action: "approved" },
      }),
    ).toBeNull();
    expect(
      gitLabReviewRequestHint({
        ...event,
        object_attributes: {
          ...event.object_attributes,
          source_project_id: 99,
        },
      }),
    ).toBeNull();
  });
  it("rejects malformed identities or a missing head on actionable events", () => {
    expect(() =>
      gitLabReviewRequestHint({ ...event, project: { id: 0 } }),
    ).toThrow("gitlab_review_webhook_invalid");
    expect(() =>
      gitLabReviewRequestHint({
        ...event,
        object_attributes: { ...event.object_attributes, last_commit: {} },
      }),
    ).toThrow("gitlab_review_webhook_invalid");
  });
});
