/** Trusted deployment receipts bind immutable GitLab images to qualified producers. */
export type GitLabRuntimeReleaseBinding = Readonly<{
  image: string;
  imageSourceCommitSha: string;
  producerActionCommitSha: string;
  producerRuntimeCommitSha: string;
  producerReleaseId: string;
}>;

export function parseGitLabRuntimeReleaseBindings(
  raw: string,
): ReadonlyMap<string, GitLabRuntimeReleaseBinding> {
  let rows: unknown;
  try {
    if (Buffer.byteLength(raw, "utf8") > 65_536) throw new Error();
    rows = JSON.parse(raw);
  } catch {
    throw new Error("gitlab_runtime_release_bindings_invalid");
  }
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > 32)
    throw new Error("gitlab_runtime_release_bindings_invalid");
  const bindings = new Map<string, GitLabRuntimeReleaseBinding>();
  for (const value of rows) {
    if (
      !value ||
      typeof value !== "object" ||
      Array.isArray(value) ||
      Object.keys(value).sort().join(",") !==
        "image,imageSourceCommitSha,producerActionCommitSha,producerReleaseId,producerRuntimeCommitSha" ||
      typeof value.image !== "string" ||
      !/^ghcr\.io\/777genius\/review-router-gitlab-runtime@sha256:[a-f0-9]{64}$/u.test(
        value.image,
      ) ||
      typeof value.imageSourceCommitSha !== "string" ||
      !/^[a-f0-9]{40}$/u.test(value.imageSourceCommitSha) ||
      typeof value.producerActionCommitSha !== "string" ||
      !/^[a-f0-9]{40}$/u.test(value.producerActionCommitSha) ||
      typeof value.producerRuntimeCommitSha !== "string" ||
      !/^[a-f0-9]{40}$/u.test(value.producerRuntimeCommitSha) ||
      typeof value.producerReleaseId !== "string" ||
      !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(value.producerReleaseId) ||
      bindings.has(value.image)
    )
      throw new Error("gitlab_runtime_release_bindings_invalid");
    bindings.set(
      value.image,
      Object.freeze({
        image: value.image,
        imageSourceCommitSha: value.imageSourceCommitSha,
        producerActionCommitSha: value.producerActionCommitSha,
        producerRuntimeCommitSha: value.producerRuntimeCommitSha,
        producerReleaseId: value.producerReleaseId,
      }),
    );
  }
  return bindings;
}

/** New setups use `current`. Managed branches stay pinned to the image they were
 * created with, so every image that still has a trusted binding is `supported`. */
export type GitLabRuntimeImages = Readonly<{
  current: string;
  supported: ReadonlySet<string>;
}>;

export function resolveGitLabRuntimeImages(input: {
  readonly current: string;
  readonly rawBindings?: string | undefined;
}): GitLabRuntimeImages {
  return Object.freeze({
    current: input.current,
    supported: new Set([
      input.current,
      ...(input.rawBindings
        ? parseGitLabRuntimeReleaseBindings(input.rawBindings).keys()
        : []),
    ]),
  });
}
