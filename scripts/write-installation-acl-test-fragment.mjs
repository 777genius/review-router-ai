// Exercise the actual generated function revokes and scoped grants as the
// restricted schema owner in the disposable worker ACL PostgreSQL fixture.
import { runtimeGrantStatements } from "./run-codex-rotating-release-migration.mjs";

const sql = runtimeGrantStatements(
  {
    roles: [
      { role: "api", username: "reviewrouter_api" },
      { role: "web", username: "reviewrouter_web" },
      { role: "worker", username: "reviewrouter_worker" },
    ],
  },
  ':"DBNAME"',
  { skipDatabaseAcl: true },
);
const revokes = sql.match(
  /DO \$revoke_runtime_functions\$[\s\S]*?\$revoke_runtime_functions\$;/gu,
);
const installation = sql.match(
  /DO \$installation_runtime_acl\$[\s\S]*?\$installation_runtime_acl\$;/gu,
);
if (revokes?.length !== 6 || installation?.length !== 2)
  throw new Error("installation_acl_test_fragments_missing");
process.stdout.write([...revokes, ...installation].join("\n"));
