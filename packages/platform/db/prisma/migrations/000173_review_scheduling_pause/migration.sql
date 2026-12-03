BEGIN;
CREATE TABLE "ReviewSchedulingPause" (
  "workspaceId" TEXT NOT NULL,
  "scopeKey" TEXT NOT NULL,
  "repositoryConnectionId" TEXT,
  "paused" BOOLEAN NOT NULL DEFAULT false,
  "revision" BIGINT NOT NULL DEFAULT 0,
  CONSTRAINT "ReviewSchedulingPause_pkey" PRIMARY KEY ("workspaceId", "scopeKey"),
  CONSTRAINT "ReviewSchedulingPause_scope_check" CHECK (
    ("scopeKey" = 'workspace' AND "repositoryConnectionId" IS NULL) OR
    ("repositoryConnectionId" IS NOT NULL AND "scopeKey" = 'repo:' || "repositoryConnectionId")
  ),
  CONSTRAINT "ReviewSchedulingPause_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ReviewSchedulingPause_repositoryConnectionId_workspaceId_fkey" FOREIGN KEY ("repositoryConnectionId", "workspaceId") REFERENCES "RepositoryConnection"("id", "workspaceId") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ReviewSchedulingPause_repositoryConnectionId_workspaceId_key" ON "ReviewSchedulingPause"("repositoryConnectionId", "workspaceId");

CREATE FUNCTION public.initialize_review_scheduling_pause() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $body$
BEGIN
  INSERT INTO public."ReviewSchedulingPause" ("workspaceId", "scopeKey")
  VALUES (NEW."id", 'workspace');
  RETURN NEW;
END
$body$;
REVOKE ALL ON FUNCTION public.initialize_review_scheduling_pause() FROM PUBLIC;
CREATE TRIGGER "Workspace_initialize_review_scheduling_pause"
AFTER INSERT ON "Workspace" FOR EACH ROW
EXECUTE FUNCTION public.initialize_review_scheduling_pause();

-- Seed before admission: creating policy rows during admission would take FK
-- parent locks and invert the existing runtime snapshot lock order.
INSERT INTO "ReviewSchedulingPause" ("workspaceId", "scopeKey")
SELECT "id", 'workspace' FROM "Workspace";
COMMIT;
