import { Badge } from "@reviewrouter/ui";
import type { ProviderLineSummary } from "../../features/provider-setup/server";
import type { RepositorySetupSummary } from "../../features/repository/public";
import {
  dashboardSectionMeta,
  type DashboardSection,
} from "../../features/dashboard-navigation/public";
import { providerLabelWithModel } from "./workspace-provider-summaries";

export function DashboardSectionHeader(
  props:
    | { readonly selectedSection: "setup" | "other" | "providers" }
    | {
        readonly selectedSection: Exclude<
          DashboardSection,
          "setup" | "other" | "providers"
        >;
        readonly repositoryCount: number;
        readonly workspaceHealth: RepositorySetupSummary;
        readonly defaultProvider: ProviderLineSummary;
      },
): React.ReactElement | null {
  const { selectedSection } = props;
  const meta = dashboardSectionMeta[selectedSection];
  const status =
    selectedSection === "other" || selectedSection === "providers"
      ? null
      : selectedSection === "repositories"
        ? `${props.repositoryCount} synced repositories`
        : selectedSection === "policy"
          ? (props.defaultProvider.profiles?.length ?? 0) > 1
            ? `${props.defaultProvider.profiles!.length} default reviewers`
            : props.defaultProvider.profile
              ? `Default: ${providerLabelWithModel(props.defaultProvider.profile)}`
              : "No default provider"
          : selectedSection === "memory"
            ? "In development"
            : "Metadata only";

  return (
    <section className="rounded-[1.5rem] border border-cyan-200/10 bg-slate-950/62 p-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_auto] xl:items-start">
        <div className="min-w-0">
          {meta.eyebrow ? (
            <p className="mb-2 font-mono text-[0.68rem] font-semibold uppercase tracking-[0.18em] text-cyan-100">
              {meta.eyebrow}
            </p>
          ) : null}
          <h2 className="text-2xl font-bold tracking-[-0.025em] text-cyan-50 sm:text-3xl">
            {meta.title}
          </h2>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-400">
            {meta.description}
          </p>
          {selectedSection === "repositories" ? (
            <RepositoryStatusCounts health={props.workspaceHealth} />
          ) : null}
        </div>
        {selectedSection === "repositories" ||
        selectedSection === "other" ||
        selectedSection === "providers" ? null : (
          <div className="flex flex-wrap gap-2 xl:justify-end">
            {selectedSection === "diagnostics" ? (
              <Badge tone={props.workspaceHealth.tone}>
                {props.workspaceHealth.label}
              </Badge>
            ) : null}
            <Badge
              tone="neutral"
              className="max-w-full shrink whitespace-normal break-words leading-5"
            >
              {status}
            </Badge>
          </div>
        )}
      </div>
    </section>
  );
}

function RepositoryStatusCounts({
  health,
}: {
  readonly health: RepositorySetupSummary;
}): React.ReactElement {
  const counts = [
    { label: "Need attention", value: health.attention, always: false },
    { label: "Setting up", value: health.settingUp, always: false },
    { label: "Review not verified", value: health.unverified, always: false },
    { label: "Ready", value: health.ready, always: true },
    { label: "Not set up", value: health.notSetUp, always: true },
  ].filter(({ value, always }) => always || value > 0);
  return (
    <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
      {counts.map(({ label, value }) => (
        <span key={label}>
          {label} {value}
        </span>
      ))}
    </p>
  );
}
