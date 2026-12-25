BEGIN;

CREATE TABLE "GitLabProjectPublisherCredential" (
  "provisioningId" UUID PRIMARY KEY REFERENCES "GitLabProjectProvisioning"("id") ON DELETE CASCADE ON UPDATE RESTRICT,
  "accountId" VARCHAR(32) NOT NULL,
  "tokenId" VARCHAR(32) NOT NULL,
  "ciphertext" TEXT NOT NULL,
  "expiresAt" TIMESTAMPTZ(3) NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "gitlab_publisher_credential_ids" CHECK (
    "accountId" ~ '^[1-9][0-9]{0,15}$' AND "tokenId" ~ '^[1-9][0-9]{0,15}$'
    AND length("ciphertext") BETWEEN 20 AND 32768
  )
);

-- New tables must not inherit ambient/default access to encrypted credentials.
DO $gitlab_publisher_acl$
DECLARE recipient record;
BEGIN
  FOR recipient IN
    SELECT DISTINCT acl.grantee, role.rolname
    FROM pg_catalog.pg_class relation
    CROSS JOIN LATERAL pg_catalog.aclexplode(
      coalesce(relation.relacl, pg_catalog.acldefault('r', relation.relowner))) acl
    LEFT JOIN pg_catalog.pg_roles role ON role.oid = acl.grantee
    WHERE relation.oid = pg_catalog.to_regclass('public."GitLabProjectPublisherCredential"')
      AND acl.grantee <> relation.relowner
  LOOP
    EXECUTE pg_catalog.format('REVOKE ALL ON TABLE public."GitLabProjectPublisherCredential" FROM %s CASCADE',
      CASE WHEN recipient.grantee = 0 THEN 'PUBLIC' ELSE pg_catalog.quote_ident(recipient.rolname) END);
  END LOOP;
  IF pg_catalog.to_regrole('reviewrouter_web') IS NOT NULL THEN
    GRANT SELECT, INSERT, DELETE ON TABLE public."GitLabProjectPublisherCredential" TO reviewrouter_web;
  END IF;
  IF pg_catalog.to_regrole('reviewrouter_api') IS NOT NULL THEN
    GRANT SELECT ON TABLE public."GitLabProjectPublisherCredential" TO reviewrouter_api;
  END IF;
END
$gitlab_publisher_acl$;

COMMIT;
