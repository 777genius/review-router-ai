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
          <p className="font-mono text-[0.68rem] font-semibold uppercase tracking-[0.18em] text-cyan-100">
            {meta.eyebrow}
          </p>
          <h2 className="mt-2 text-2xl font-bold tracking-[-0.025em] text-cyan-50 sm:text-3xl">
            {meta.title}
          </h2>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-400">
            {meta.description}
          </p>
          {selectedSection === "repositories" ? (
            <div className="mt-4 flex flex-wrap gap-2">
              {props.workspaceHealth.attention > 0 ? (
                <ReadinessInlineStat
                  label="Need attention"
                  value={props.workspaceHealth.attention}
                  tone="danger"
                />
              ) : null}
              {props.workspaceHealth.settingUp > 0 ? (
                <ReadinessInlineStat
                  label="Setting up"
                  value={props.workspaceHealth.settingUp}
                  tone="warning"
                />
              ) : null}
              {props.workspaceHealth.unverified > 0 ? (
                <ReadinessInlineStat
                  label="Review not verified"
                  value={props.workspaceHealth.unverified}
                  tone="warning"
                />
              ) : null}
              <ReadinessInlineStat
                label="Ready"
                value={props.workspaceHealth.ready}
                tone={props.workspaceHealth.ready > 0 ? "success" : "neutral"}
              />
              <ReadinessInlineStat
                label="Not set up"
                value={props.workspaceHealth.notSetUp}
                tone="neutral"
              />
            </div>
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

function ReadinessInlineStat({
  label,
  value,
  tone,
}: {
  readonly label: string;
  readonly value: number;
  readonly tone: "success" | "warning" | "danger" | "neutral";
}): React.ReactElement {
  const toneClass =
    tone === "success"
      ? "border-lime-300/25 text-lime-100"
      : tone === "warning"
        ? "border-amber-300/25 text-amber-100"
        : tone === "danger"
          ? "border-red-300/25 text-red-100"
          : "border-slate-500/30 text-slate-300";

  return (
    <span
      className={[
        "inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-semibold",
        toneClass,
      ].join(" ")}
    >
      <span className="font-mono text-[0.68rem] uppercase tracking-[0.14em]">
        {label}
      </span>
      <span className="text-sm text-cyan-50">{value}</span>
    </span>
  );
}
