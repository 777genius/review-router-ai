/** Our record of a managed review branch. */
export type GitLabManagedBranchReceipt = Readonly<{
  name: string;
  baseSha: string;
  commitSha: string | null;
  runtimeImage: string;
  baseHasRootCi: boolean;
  runnerTag: string | null;
  state:
    | "create_pending"
    | "protect_pending"
    | "ready"
    | "update_pending"
    | "repair_required";
}>;
