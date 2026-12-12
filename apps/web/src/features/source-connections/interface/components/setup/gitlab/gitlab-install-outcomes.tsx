import { Badge } from "@reviewrouter/ui";

export type ProjectOutcome = {
  readonly projectId: string;
  readonly status: "fulfilled" | "rejected";
  readonly result?: {
    readonly mode: string;
    readonly reason?: string;
    readonly lintErrors?: readonly string[];
  };
  readonly error?: { readonly code: string };
};

const notInstalledReasons: Readonly<Record<string, string>> = {
  ci_lint_invalid:
    "GitLab could not build the project's pipeline with ReviewRouter included. Check that the control project exists and is readable, and that the project's own CI file is valid.",
  existing_ci_config_path_not_owned:
    "The project runs another pipeline file, so ReviewRouter was left out.",
  project_settings_permission_missing:
    "The access token needs the Maintainer role on this project.",
  setup_merge_request_permission_missing:
    "The access token needs at least the Developer role on this project.",
};

function notInstalled(
  results: readonly ProjectOutcome[],
): readonly { readonly projectId: string; readonly reason: string }[] {
  return results.flatMap((outcome) => {
    if (outcome.status === "rejected") {
      return [
        {
          projectId: outcome.projectId,
          reason: `The setup failed (${outcome.error?.code ?? "unknown_error"}).`,
        },
      ];
    }
    if (outcome.result?.mode !== "skipped") return [];
    const detail = outcome.result.lintErrors?.[0];
    return [
      {
        projectId: outcome.projectId,
        reason: `${
          notInstalledReasons[outcome.result.reason ?? ""] ??
          "ReviewRouter was not installed in this project."
        }${detail ? ` GitLab says: ${detail}` : ""}`,
      },
    ];
  });
}

export function NotInstalledPanel({
  results,
  projects,
}: {
  readonly results: readonly ProjectOutcome[];
  readonly projects: readonly {
    readonly projectId: string;
    readonly fullName: string;
  }[];
}): React.ReactElement | null {
  const items = notInstalled(results);
  if (items.length === 0) return null;
  return (
    <div className="rounded-2xl border border-amber-300/20 bg-amber-300/[0.06] p-5">
      <Badge tone="warning">Not installed</Badge>
      <ul className="mt-3 grid gap-2 text-sm leading-6 text-slate-300">
        {items.map((item) => (
          <li key={item.projectId}>
            <span className="font-medium text-cyan-50">
              {projects.find((project) => project.projectId === item.projectId)
                ?.fullName ?? `Project #${item.projectId}`}
            </span>
            : {item.reason}
          </li>
        ))}
      </ul>
    </div>
  );
}
