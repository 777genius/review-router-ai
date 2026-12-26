import { CodeBlock } from "@reviewrouter/ui";

const configToml = `[[runners]]
  executor = "docker"
  [runners.docker]
    privileged = true`;

/** How to add the dedicated runner that protected review needs. */
export function GitLabRunnerGuide({
  baseUrl,
}: {
  readonly baseUrl: string;
}): React.ReactElement {
  return (
    <details className="space-y-3 text-sm leading-6 text-slate-300 [overflow-wrap:anywhere]">
      <summary className="cursor-pointer text-cyan-50">
        How to set up a runner for protected review
      </summary>
      <p>
        Use a separate host for this runner. In the GitLab project open
        Settings, CI/CD, Runners and create a project runner with “Protected”
        enabled. Give it a tag such as reviewrouter and enter the same tag in
        project setup, or leave both empty and enable “Run untagged jobs”.
      </p>
      <p>
        Register it on that host with the token GitLab shows (replace
        RUNNER_TOKEN):
      </p>
      <CodeBlock
        code={`sudo gitlab-runner register --non-interactive --url ${baseUrl} --token RUNNER_TOKEN --executor docker --docker-image alpine:latest --docker-privileged`}
      />
      <p>For an already registered runner, set this in config.toml:</p>
      <CodeBlock code={configToml} language="text" />
    </details>
  );
}
