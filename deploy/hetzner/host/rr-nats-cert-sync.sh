#!/usr/bin/env bash
# Keep the NATS lifecycle certificate in step with the Caddy-managed certificate for the same host.
# Caddy renews it; NATS reads a copy, so a copy that is never refreshed would break a fresh worker start.
set -euo pipefail
SRC="${RR_NATS_CERT_SRC:-/var/lib/caddy/.local/share/caddy/certificates/acme-v02.api.letsencrypt.org-directory/identity.agentteams.live}"
DST="${RR_NATS_CERT_DST:-/srv/platform/projects/review-router/nats/certs}"
HOST=identity.agentteams.live
RELOAD="${RR_NATS_RELOAD:-1}"
crt="$SRC/$HOST.crt"; key="$SRC/$HOST.key"
[ -s "$crt" ] && [ -s "$key" ] || { echo "rr-nats-cert-sync: source certificate missing" >&2; exit 1; }
if cmp -s "$crt" "$DST/tls.crt" && cmp -s "$key" "$DST/tls.key"; then exit 0; fi
# The key must belong to the certificate and the certificate must stay valid for at least ten more days.
[ "$(openssl x509 -in "$crt" -noout -pubkey | sha256sum)" = "$(openssl pkey -in "$key" -pubout | sha256sum)" ] \
  || { echo "rr-nats-cert-sync: key does not match certificate" >&2; exit 1; }
openssl x509 -in "$crt" -noout -checkend 864000 >/dev/null \
  || { echo "rr-nats-cert-sync: new certificate expires within ten days" >&2; exit 1; }
tmp="$(mktemp -d "$DST/.sync.XXXXXX")"; trap 'rm -rf "$tmp"' EXIT
install -m 0600 -o 1000 -g 1000 "$key" "$tmp/tls.key"
install -m 0644 -o root -g root "$crt" "$tmp/tls.crt"
mv -f "$tmp/tls.key" "$DST/tls.key"; mv -f "$tmp/tls.crt" "$DST/tls.crt"
if [ "$RELOAD" = 1 ]; then
  docker kill -s HUP rr-nats >/dev/null
  sleep 2
  [ "$(docker inspect -f '{{.State.Running}}' rr-nats)" = true ] || { echo "rr-nats-cert-sync: rr-nats not running after reload" >&2; exit 1; }
fi
echo "rr-nats-cert-sync: installed certificate valid until $(openssl x509 -in "$DST/tls.crt" -noout -enddate | cut -d= -f2)"
