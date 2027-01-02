-- Record the producer-attested related-target contract without changing existing releases.
ALTER TABLE "ProducerRelease" ADD COLUMN "relatedTargetProfile" JSONB;
