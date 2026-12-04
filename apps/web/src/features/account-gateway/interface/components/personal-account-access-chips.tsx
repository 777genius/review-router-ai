import type { ReactNode } from "react";
import { accountsCopy } from "../../application/accounts-copy";
import { dashboardSectionHref } from "../../../dashboard-navigation/public";
import type { PersonalAccessSummary } from "../../application/personal-accounts";

// Only real workspaces are listed. The personal workspace is hidden from the
// workspace picker once others exist, so it appears only while it is current.
export function AccessSummaryChips({
  summary,
  currentWorkspaceId,
}: {
  summary: PersonalAccessSummary | undefined;
  currentWorkspaceId: string | undefined;
}) {
  const organizations = summary?.organizations ?? [];
  const personalCurrent = Boolean(
    summary?.personalWorkspaceId &&
    summary.personalWorkspaceId === currentWorkspaceId,
  );
  return (
    <div
      className="mt-2 flex min-w-0 flex-wrap items-center gap-1.5 text-xs text-slate-300"
      aria-label="Available in"
    >
      {personalCurrent ? (
        <AccessChip
          title={summary?.personalWorkspace?.label}
          avatarUrl={summary?.personalWorkspace?.avatarUrl}
        >
          {summary?.personalWorkspace?.label ?? accountsCopy.personal}
        </AccessChip>
      ) : null}
      {summary &&
      !personalCurrent &&
      !organizations.length &&
      !summary.hasRestrictedAccess ? (
        <span className="text-slate-400">{accountsCopy.notShared}</span>
      ) : null}
      {organizations.map((organization) => (
        <AccessChip
          key={organization.workspaceId}
          href={dashboardSectionHref("setup", organization.workspaceId)}
          title={organization.label}
          avatarUrl={organization.avatarUrl}
        >
          {organization.label}
        </AccessChip>
      ))}
      {summary && summary.hasRestrictedAccess ? (
        <span className="rounded-full border border-amber-300/20 bg-amber-300/[0.06] px-2 py-1 text-amber-100">
          {accountsCopy.privacy}
        </span>
      ) : null}
    </div>
  );
}

function AccessChip({
  href,
  title,
  avatarUrl,
  children,
}: {
  href?: string | undefined;
  title?: string | undefined;
  avatarUrl?: string | null | undefined;
  children: ReactNode;
}) {
  // Truncation lives on the inner text, never on the chip: an overflow-hidden
  // parent would clip the corner avatar pinned outside the chip box.
  const className =
    "relative inline-flex max-w-48 items-center rounded-full border border-cyan-200/15 bg-white/[0.035] px-2 py-1";
  return href ? (
    <a
      href={href}
      title={title}
      className={`${className} text-cyan-100 transition-colors hover:border-cyan-200/40 hover:text-cyan-50`}
    >
      <span className="min-w-0 truncate">{children}</span>
      <ChipAvatar avatarUrl={avatarUrl} label={title ?? ""} />
    </a>
  ) : (
    <span className={className} title={title}>
      <span className="min-w-0 truncate">{children}</span>
      <ChipAvatar avatarUrl={avatarUrl} label={title ?? ""} />
    </span>
  );
}

// Mini org picture pinned to the chip corner, flush against it; without a
// picture the org initial is drawn instead so the corner is never empty.
function ChipAvatar({
  avatarUrl,
  label,
}: {
  avatarUrl?: string | null | undefined;
  label: string;
}): React.ReactElement | null {
  if (!avatarUrl && !label) return null;
  return (
    <span
      aria-hidden="true"
      className="absolute -right-1.5 -top-1.5 grid size-4 place-items-center overflow-hidden rounded-full bg-cyan-200/25 text-[0.6rem] font-bold leading-none text-cyan-50 ring-2 ring-[var(--rr-page-bg)]"
    >
      {avatarUrl ? (
        <img
          src={avatarUrl}
          alt=""
          className="size-full object-cover"
          draggable={false}
          loading="lazy"
          referrerPolicy="no-referrer"
        />
      ) : (
        label.slice(0, 1).toUpperCase()
      )}
    </span>
  );
}
