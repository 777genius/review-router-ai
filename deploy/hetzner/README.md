# Hetzner production release

`release.sh` ships a commit to the Hetzner production host in one command, without waiting for CI or a registry.
The image is built on the host from a `git archive` of the exact commit.

## When to use it

Use it for a normal application release (web, api, worker, skills scan) when the image changes, with or without a
database migration. For env-only changes use `fleet-overlay/` directly. For grants only, see `db-grants/`.

## Steps, in order

1. `build <sha>`: archive the commit, upload it, `docker build` on the host, check the image revision label.
2. `backup`: start a full pgBackRest backup and print the last backup entry.
3. `migrate <sha>`: `prisma migrate deploy`, then the canonical runtime ACL, then the worker repository sync grant.
4. `swap <sha>`: upload the fleet overlay, run `prepare` and `plan`. It only applies with `--apply`.
5. `verify <sha>`: require exactly one healthy container per role at the full requested revision with no restarts, run the same immutable privilege-checker bytes inside the inspected API and worker containers with each expected database role, then check API `/ready`. Any failed check stops the command.

`all <sha> [--apply]` runs every step. Without `--apply` it stops after the plan and does not run `verify`.
A full 40-character lowercase hex sha is required. Each swap preparation gets a
unique private directory and prints its controller path; a later apply cannot
overwrite an earlier plan or collide with it within the same minute.

```bash
RR_DRY_RUN=1 deploy/hetzner/release.sh all <sha> --apply   # print the commands, run nothing
deploy/hetzner/release.sh all <sha>                        # up to the plan
deploy/hetzner/release.sh swap <sha> --apply               # replace the fleet
deploy/hetzner/release.sh verify <sha>
```

Settings: `RR_HOST` (default is the production ssh target) and `RR_API_READY` (readiness URL).

To change env in the same fleet run as the image, set `RR_SWAP_EXTRA_UPDATES` to a local JSON file with an array of
[fleet-overlay updates](fleet-overlay/README.md) for `swap` (or `all`). They are appended after the three release
identity keys, which they may not touch, and go through the same overlay validation and CAS. The plan prints key
names and value hashes only. Without the variable, `swap` sends exactly what it sent before.

```bash
umask 077   # the file is copied with its mode; keep it private if it ever carries a value
echo '[{"key":"REVIEW_ROUTER_HOSTED_PROGRESS_COMMENT_WRITES","op":"unset","roles":["api","worker","scan"]}]' > ~/extra.json
RR_SWAP_EXTRA_UPDATES=~/extra.json deploy/hetzner/release.sh swap <sha>   # plan only
```

The file is checked locally before anything runs (also for `all`, before build and migrate). Allowed fields are
`key`, `op`, `value`, `roles` and `containerOnly`; an unknown field or an empty `roles` list is refused.

Test the script with `bash deploy/hetzner/release.test.sh`; it uses stub ssh, scp, curl and git.

## What it does not do

- It does not touch the native Gateway engine. That swap is a separate procedure.
- The worker grant step is required after the ACL step, because the canonical ACL revokes the worker repository
  sync privilege. The `migrate` step runs both in that order. Do not run the ACL alone.
- Verification runs `scripts/check-runtime-db-privileges.mjs` from the exact same stdin-delivered bytes inside both inspected API and worker containers. It sets and verifies `REVIEW_ROUTER_EXPECT_DB_ROLE` independently for `reviewrouter_api` and `reviewrouter_worker`.
  It rejects an unexpected database role, missing privileges, permission-error dead letters, or an unreadable outbox in either role.

## Rollback

`swap --apply` stops the old containers and keeps them, renamed `*-before-ovl-<ts>`. To roll back, stop the new
containers and rename them away, rename the saved `*-before-ovl-*` containers back to their original names (this
script only picks names without `before`) and start them (`docker start <name>`). They carry their old env too, so
env changes made with `RR_SWAP_EXTRA_UPDATES` are undone in the containers; restore the canonical env files from the
custody `snapshot.json` as well (see [fleet-overlay](fleet-overlay/README.md)). Database
migrations are not reverted, so only ship migrations that the previous image can run against.

## Where build state lives

The source archive is created in a private temporary directory on your machine, its
sha256 is checked on the host before it is extracted, and build state (including the
image id that later steps read) is kept in `/srv/platform/projects/review-router/builds`,
owned by root with mode 0700. Later steps refuse to run if that directory is not
root-only.
