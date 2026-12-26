/** Trusted deployment receipts bind immutable GitLab images to qualified producers. */
export type GitLabRuntimeReleaseBinding = Readonly<{
  image: string;
  imageSourceCommitSha: string;
  producerActionCommitSha: string;
  producerRuntimeCommitSha: string;
  producerReleaseId: string;
  /** The image's job works against a self-managed instance. */
  supportsSelfManaged?: true;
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
      ("supportsSelfManaged" in value && value.supportsSelfManaged !== true) ||
      Object.keys(value)
        .filter((key) => key !== "supportsSelfManaged")
        .sort()
        .join(",") !==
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
        ...("supportsSelfManaged" in value
          ? { supportsSelfManaged: true as const }
          : {}),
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
  /** The subset that may run on a self-managed instance. */
  selfManaged: ReadonlySet<string>;
}>;

export function resolveGitLabRuntimeImages(input: {
  readonly current: string;
  readonly rawBindings?: string | undefined;
}): GitLabRuntimeImages {
  const bindings = input.rawBindings
    ? [...parseGitLabRuntimeReleaseBindings(input.rawBindings).values()]
    : [];
  return Object.freeze({
    current: input.current,
    supported: new Set([input.current, ...bindings.map(({ image }) => image)]),
    selfManaged: new Set(
      bindings
        .filter(({ supportsSelfManaged }) => supportsSelfManaged)
        .map(({ image }) => image),
    ),
  });
}

/** Admission is instance-specific; a trusted GitLab.com image need not support
 * a self-managed server. Existing branches may keep any eligible old digest. */
export function supportedGitLabRuntimeImagesForSource(
  images: GitLabRuntimeImages,
  sourceBaseUrl: string,
): ReadonlySet<string> {
  return sourceBaseUrl === "https://gitlab.com"
    ? images.supported
    : images.selfManaged;
}

/** Only creating a new branch requires the operator's current image. */
export function currentGitLabRuntimeImageForSource(
  images: GitLabRuntimeImages,
  sourceBaseUrl: string,
): string {
  if (
    !supportedGitLabRuntimeImagesForSource(images, sourceBaseUrl).has(
      images.current,
    )
  )
    throw new Error("gitlab_protected_runtime_unavailable");
  return images.current;
}
