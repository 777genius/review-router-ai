#!/usr/bin/env python3
"""One-off split of apps/web/app/dashboard/dashboard-copy.ts (+ test) by export.

Every chunk is a verbatim 1-based inclusive line range of the source; each
range is anchored by the text its first line must start with, so a shifted
source fails loudly instead of producing a wrong split.
"""
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
WEB = ROOT / "apps/web"
SRC = WEB / "app/dashboard/dashboard-copy.ts"
TEST = WEB / "app/dashboard/dashboard-copy.test.ts"

src = SRC.read_text().split("\n")
test = TEST.read_text().split("\n")


def chunk(lines, start, end, anchor):
    first = lines[start - 1]
    if not first.startswith(anchor):
        sys.exit(f"anchor mismatch at {start}: {first!r} !startswith {anchor!r}")
    if lines[end - 1] not in ("}", "};", "} as const;", "});"):
        sys.exit(f"range {start}-{end} ends on {lines[end - 1]!r}")
    return "\n".join(lines[start - 1 : end])


def write(rel, header, chunks):
    path = WEB / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    body = "\n\n".join(chunks)
    path.write_text((header + "\n\n" if header else "") + body + "\n")
    print(f"wrote {rel} ({len(path.read_text().splitlines())} lines)")


F = "src/features"

write(
    f"{F}/dashboard-mutations/application/dashboard-error-copy.ts",
    'import { repositoryAccessErrorPresentation } from "./dashboard-repository-access-copy";',
    [
        chunk(src, 251, 332, "export type CodexRotatingProviderState"),
        chunk(src, 467, 758, "export function dashboardErrorText("),
        chunk(src, 781, 825, "/** Shared safe presentation for provisioning outcomes"),
    ],
)
write(
    f"{F}/dashboard-mutations/application/dashboard-notice-copy.ts",
    None,
    [chunk(src, 60, 249, "export function dashboardNoticeText(")],
)
write(
    f"{F}/repository/application/repository-setup-copy.ts",
    None,
    [
        chunk(src, 14, 58, "export const repositoryWorkflowUpdateCopy"),
        chunk(src, 366, 375, "export function isSetupRecoveryIssue("),
    ],
)
write(
    f"{F}/repository/application/org-ruleset-copy.ts",
    None,
    [chunk(src, 408, 465, "export function orgRulesetStatusTone(")],
)
write(
    f"{F}/source-connections/application/source-installation-copy.ts",
    None,
    [
        chunk(src, 7, 12, "type DashboardWorkspaceInstallation"),
        chunk(src, 377, 406, "export function workspaceInstallSummary("),
        chunk(src, 767, 779, "export function buildInstallationSettingsUrl("),
    ],
)
write(
    f"{F}/provider-setup/application/provider-secret-check-errors.ts",
    None,
    [chunk(src, 334, 341, "export function isProviderSecretCheckError(")],
)
write(
    f"{F}/dashboard-navigation/application/memory-error-codes.ts",
    None,
    [chunk(src, 343, 364, "export function isMemoryError(")],
)
write(
    f"{F}/auth/application/csv-env.ts",
    None,
    [chunk(src, 760, 765, "export function readCsvEnv(")],
)

write(
    f"{F}/dashboard-mutations/application/dashboard-repository-access-copy.test.ts",
    'import { describe, expect, it } from "vitest";\n'
    'import { dashboardErrorText } from "./dashboard-error-copy";\n'
    "import {\n"
    "  repositoryAccessErrorPresentation,\n"
    "  repositoryAccessPresentation,\n"
    '} from "./dashboard-repository-access-copy";',
    [chunk(test, 10, 79, 'describe("repository access recovery"')],
)
write(
    f"{F}/dashboard-mutations/application/dashboard-error-copy.test.ts",
    'import { describe, expect, it } from "vitest";\n'
    "import {\n"
    "  codexRotatingProviderStateCopy,\n"
    "  dashboardErrorText,\n"
    "  workflowSetupOutcomePresentation,\n"
    '} from "./dashboard-error-copy";',
    [
        chunk(test, 81, 112, 'describe("dashboard Codex rotating OAuth copy"'),
        chunk(test, 114, 130, "it.each(["),
        chunk(test, 132, 137, 'it("quotes the safe code'),
        chunk(test, 139, 153, "it.each(["),
        chunk(test, 155, 174, 'it("retains useful safe workflow diagnostics'),
    ],
)
