export const gitLabRunnerWarning =
  "Reviews run on your runners. Their administrators can access the review credentials.";

/** Protected review only: the model sandbox does not start in a default container. */
export const gitLabPrivilegedRunnerWarning =
  "A Docker runner needs privileged = true for these reviews. That weakens runner isolation: a privileged job can take over the runner host. Use a dedicated runner that runs no other projects.";
