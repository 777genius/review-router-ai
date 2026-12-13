-- Ordered lookup for the latest processed delivery of an installation.
-- Apply during the existing webhook writer drain; retained rows are unchanged.
CREATE INDEX "GitHubWebhookDelivery_installation_revision_idx"
ON "GitHubWebhookDelivery" ("installationId", "status", "updatedAt" DESC, "id" DESC);
