// Exercise the actual generated runtime ACL in disposable PostgreSQL fixtures.
import {
  runtimeGrantStatements,
  runtimeAclGateStatements,
} from "./run-codex-rotating-release-migration.mjs";

const configuration = {
  roles: [
    { role: "api", username: "reviewrouter_api" },
    { role: "web", username: "reviewrouter_web" },
    { role: "worker", username: "reviewrouter_worker" },
    {
      role: "effect-authority",
      username: "reviewrouter_codex_effect_authority",
    },
    {
      role: "comment-token-custody",
      username: "reviewrouter_comment_token_custody",
    },
  ],
};
const sql = runtimeGrantStatements(configuration, ':"DBNAME"', {
  skipDatabaseAcl: true,
});
if (process.argv[2] === "--closed-gate") {
  process.stdout.write(runtimeAclGateStatements(configuration));
} else if (process.argv[2] === "--resolution-lock") {
  const resolution = sql.match(
    /DO \$resolution_repository_lock_acl\$[\s\S]*?\$resolution_repository_lock_acl\$;/gu,
  );
  if (resolution?.length !== 2)
    throw new Error("resolution_acl_test_fragments_missing");
  process.stdout.write(resolution.join("\n"));
} else {
  const revokes = sql.match(
    /DO \$revoke_runtime_functions\$[\s\S]*?\$revoke_runtime_functions\$;/gu,
  );
  const installation = sql.match(
    /DO \$installation_runtime_acl\$[\s\S]*?\$installation_runtime_acl\$;/gu,
  );
  const repositoryWebhook = sql.match(
    /DO \$repository_webhook_runtime_acl\$[\s\S]*?\$repository_webhook_runtime_acl\$;/gu,
  );
  if (
    revokes?.length !== 6 ||
    installation?.length !== 2 ||
    repositoryWebhook?.length !== 1
  )
    throw new Error("installation_acl_test_fragments_missing");
  process.stdout.write(
    [...revokes, ...installation, ...repositoryWebhook].join("\n"),
  );
}
