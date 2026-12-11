# Host units

Installed by hand on the production host (no deploy step ships them):

- `rr-nats-cert-sync.sh` -> `/usr/local/sbin/`, `rr-nats-cert-sync.service` and
  `.timer` -> `/etc/systemd/system/`, then `systemctl enable --now rr-nats-cert-sync.timer`.
  Copies Caddy's renewed `identity.agentteams.live` certificate into the NATS
  lifecycle certificate directory and signals `rr-nats` to reload.
  `RR_NATS_CERT_DST` and `RR_NATS_RELOAD=0` allow a dry test against a scratch directory.
