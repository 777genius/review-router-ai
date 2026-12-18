import { z } from "zod";

export const gitLabReviewRequestIngressEventType =
  "gitlab.merge_request.review_request_ingress";
export const gitLabReviewRequestIngressEventVersion = 1;

/** A webhook is only a hint. Authenticate its project and re-read the MR before
 * using this value to register or cancel a review request. */
export type GitLabReviewRequestHint =
  | Readonly<{
      command: "request";
      projectId: string;
      mergeRequestIid: number;
      trigger: "opened" | "synchronize" | "ready" | "target_changed";
      expectedHeadSha: string;
      draftAtIngress: boolean;
    }>
  | Readonly<{
      command: "cancel";
      projectId: string;
      mergeRequestIid: number;
      trigger: "closed" | "draft";
    }>;

const hintBase = {
  projectId: z
    .string()
    .regex(/^[1-9][0-9]{0,15}$/u)
    .refine((value) => Number.isSafeInteger(Number(value))),
  mergeRequestIid: z.number().int().positive().refine(Number.isSafeInteger),
};
const ingressSchema = z
  .object({
    protocolVersion: z.literal(1),
    deliveryIdentityHash: z.string().regex(/^[a-f0-9]{64}$/u),
    scmRepositoryIdentityId: z.string().min(1).max(255),
    hint: z.discriminatedUnion("command", [
      z
        .object({
          ...hintBase,
          command: z.literal("request"),
          trigger: z.enum(["opened", "synchronize", "ready", "target_changed"]),
          expectedHeadSha: z.string().regex(/^[a-f0-9]{40}$/u),
          draftAtIngress: z.boolean(),
        })
        .strict(),
      z
        .object({
          ...hintBase,
          command: z.literal("cancel"),
          trigger: z.enum(["closed", "draft"]),
        })
        .strict(),
    ]),
  })
  .strict();

export type GitLabReviewRequestIngressPayload = z.infer<typeof ingressSchema>;
export function parseGitLabReviewRequestIngressPayload(
  value: unknown,
): GitLabReviewRequestIngressPayload {
  return ingressSchema.parse(value);
}

/** Normalize only lifecycle changes relevant to automatic reviews. A renamed
 * MR, approval, or discussion update must not start another model run. */
export function gitLabReviewRequestHint(
  payload: unknown,
): GitLabReviewRequestHint | null {
  const event = record(payload);
  if (event.object_kind !== "merge_request") return null;
  const project = record(event.project);
  const mr = record(event.object_attributes);
  const projectId = positiveInteger(project.id);
  const sourceId = positiveInteger(mr.source_project_id);
  const targetId = positiveInteger(mr.target_project_id);
  const iid = positiveInteger(mr.iid);
  if (!projectId || !sourceId || !targetId || !iid)
    throw new Error("gitlab_review_webhook_invalid");
  // The protected runner supports same-project merge requests only.
  if (sourceId !== projectId || targetId !== projectId) return null;
  const common = { projectId: String(projectId), mergeRequestIid: iid };
  if (mr.action === "close" || mr.action === "merge")
    return { ...common, command: "cancel", trigger: "closed" };
  if (mr.action !== "open" && mr.action !== "reopen" && mr.action !== "update")
    return null;

  const changes = optionalRecord(event.changes);
  const draftChange = optionalRecord(changes.draft);
  const targetChange = optionalRecord(changes.target_branch);
  const changedDraft =
    typeof draftChange.previous === "boolean" &&
    typeof draftChange.current === "boolean" &&
    draftChange.previous !== draftChange.current;
  if (mr.action === "update" && changedDraft && draftChange.current === true)
    return { ...common, command: "cancel", trigger: "draft" };
  const targetChanged =
    typeof targetChange.previous === "string" &&
    typeof targetChange.current === "string" &&
    targetChange.previous !== targetChange.current;
  const synchronized =
    typeof mr.oldrev === "string" && /^[a-f0-9]{40}$/iu.test(mr.oldrev);
  const trigger =
    mr.action === "open" || mr.action === "reopen"
      ? "opened"
      : changedDraft && draftChange.current === false
        ? "ready"
        : synchronized
          ? "synchronize"
          : targetChanged
            ? "target_changed"
            : null;
  if (!trigger) return null;
  const commit = record(mr.last_commit);
  if (
    typeof commit.id !== "string" ||
    !/^[a-f0-9]{40}$/iu.test(commit.id) ||
    typeof mr.draft !== "boolean"
  )
    throw new Error("gitlab_review_webhook_invalid");
  return {
    ...common,
    command: "request",
    trigger,
    expectedHeadSha: commit.id.toLowerCase(),
    draftAtIngress: mr.draft,
  };
}

function positiveInteger(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0
    ? value
    : null;
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("gitlab_review_webhook_invalid");
  return value as Record<string, unknown>;
}

function optionalRecord(value: unknown): Record<string, unknown> {
  return value === undefined || value === null ? {} : record(value);
}
