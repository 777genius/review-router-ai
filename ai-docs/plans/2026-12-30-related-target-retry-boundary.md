# Related-target retry: current safety boundary

Cross-lease retry is **not qualified**. A missing dispatch row, a single
`not_dispatched` row, an expired lease or a lease tombstone does not prove that
an earlier model call had no effect. `assertNoUnknownRelatedTargetEffect`
rejects any prior lease or matching tombstone. Unknown effects remain errors.

The immutable V4 map, checkout, dispatch admission, relay and receipt
verification bind each request to its reviewer lane. A V4 relay forward needs
a durable reservation; completed evidence needs native completion and a
receipt for the same authorization, execution, slot, lease, fence, manifest
and route. The existing native no-effect retry is limited to the same lease and
live original allocation. It does not prove safety after a lease changes.

Protected GitLab uses Account Gateway: its configuration guard rejects direct
and mixed direct/Gateway configurations. A related-target release cannot
silently capture direct transport as V3; the legacy GitHub direct path remains.

## Missing isolation proof

The protected GitLab engine's `src/gitlab-model-sandbox.ts` creates user and
PID namespaces but no network namespace, and binds DNS configuration. The
launcher `packages/features/review-publishing/src/interface/cli/gitlab-managed-review-process.ts`
drops privileges and filters environment variables but does not deny network
access. The privileged GitLab Docker runner must reach GitLab and ReviewRouter.
Neither filtered environment nor the intended loopback bridge proves that all
possible model-side traffic goes through the dispatch ledger.

`--unshare-net` alone would break the current parent-hosted TCP loopback bridge.
One candidate is a separate network namespace per reviewer, an isolated local
TCP-to-Unix-socket bridge inside it, and a narrowly scoped Unix socket to the
trusted parent. The parent must still validate the lane, lease and dispatch
on every request. This requires verifying loopback initialization in the
actual user namespace, controlled socket mounts and permissions, closure of
inherited file descriptors, lifecycle and resource limits, and absence of
other reachable sockets or external/host routes. There is no existing Unix
bridge in the engine to reuse, and CLI support for a direct Unix endpoint is
not established. The candidate has not been implemented or qualified.

Before relaxing the fence, the exact server-admitted engine and runtime image
must attest mandatory isolation and routing for every model call; real runner
tests must prove the intended bridge works while direct egress, host loopback,
other sockets and credential access fail. Under the admission transaction,
the server must also fence late forwards and check the complete authoritative
history of every earlier lease for the invocation and vote. Missing or compacted
history requires a durable, server-owned complete no-effect summary; any
unknown, pending, completed, foreign or unverifiable effect must remain denied.
Concurrency between admission, forwarding, expiry and settlement needs real
PostgreSQL tests, followed by release-image and live GitLab E2E qualification.

The current HTTP → relay → PostgreSQL test covers both reviewer lanes, missing
reservation, foreign route, completed receipt, replay and unknown outcome. It
uses a local mock Gateway and a test-only allocation lock; production allocation
selection is tested separately. It is not evidence of release isolation or a
live provider call. Run it with a disposable PostgreSQL database:

```sh
REVIEW_ROUTER_TEST_DATABASE_URL='<local-test-database-url>' \
  node_modules/.bin/vitest run apps/api/src/review-run-gateway-byte-limits.test.ts \
  -t 'V4 HTTP reservation'
```
