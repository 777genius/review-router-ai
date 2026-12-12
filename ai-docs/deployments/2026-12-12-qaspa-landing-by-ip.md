# QASPA landing on the production host (by IP): deployment

- Task ID: `2026-12-12-qaspa-landing-by-ip`.
- Goal: the QASPA marketing landing (repository `qaspa-org/qaspa`, directory
  `ladning/`, Draft PR #89) is reachable on the production host by its IP until a
  domain is attached.
- Affected services/targets: production host Caddy only. Not ReviewRouter code.
- Implementation reference: `qaspa-org/qaspa` branch `feat/qaspa-landing`,
  commit `28851407e` (static Next export, `pnpm build` in `ladning/`).
- Last updated: `2026-12-12`.

## Environment status

| Environment / target | Status     | Actual deployed version / image | Last verified (UTC) | Evidence / next step / blocker                                                                                                                   |
| -------------------- | ---------- | ------------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| production host      | `deployed` | QASPA `28851407e`               | 2026-12-12          | `http://37.27.125.57/` answers 200 with the Qaspa title and static assets; `reviewrouter.org`, `api.reviewrouter.org` and Identity still answer. |

## What was installed

- Files: `/srv/platform/projects/qaspa-landing/static-web/releases/<sha>/site`,
  with `current` pointing at the active release (`168bf4c18` is the previous one).
- Caddy: `/etc/caddy/projects/qaspa-landing.caddy`, an `http://37.27.125.57`
  site with `file_server`, `X-Robots-Tag: noindex, nofollow` and cache headers.
  It was checked with `caddy validate` and applied with a graceful reload.
- HTTP only: a certificate cannot be issued for a bare IP.

## Attaching the domain later

Replace `http://37.27.125.57` in that file with the domain, remove the
`X-Robots-Tag` header, validate and reload Caddy. Point the DNS record at the host
first so the certificate can be issued.

## Rollback

Point `current` back at the previous release directory, or delete
`/etc/caddy/projects/qaspa-landing.caddy` and reload Caddy to remove the site.
