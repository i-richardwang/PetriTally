-- AI annotation no longer adopts changes on its own: a person decides every
-- change, so pre-authorization grants and the AI-applied review state go.
-- Revisions a grant once wrote keep their place in the history as human
-- decisions, since a person authorized them.
DROP TRIGGER "revoke_changed_annotation_instructions" ON "models";--> statement-breakpoint
DROP FUNCTION "revoke_stale_annotation_grants"();--> statement-breakpoint
ALTER TABLE "annotation_revisions" DROP CONSTRAINT "revision_source";--> statement-breakpoint
ALTER TABLE "annotation_revisions" DISABLE TRIGGER "immutable_annotation_revision";--> statement-breakpoint
UPDATE "annotation_revisions" SET "source" = 'human' WHERE "source" = 'grant';--> statement-breakpoint
ALTER TABLE "annotation_revisions" ENABLE TRIGGER "immutable_annotation_revision";--> statement-breakpoint
ALTER TABLE "annotation_revisions" DROP CONSTRAINT "annotation_revisions_grant_id_annotation_grants_id_fk";--> statement-breakpoint
ALTER TABLE "annotation_revisions" DROP COLUMN "grant_id";--> statement-breakpoint
ALTER TABLE "annotations" DROP COLUMN "ai_applied";--> statement-breakpoint
DROP TABLE "annotation_grants";--> statement-breakpoint
ALTER TABLE "annotation_revisions" ADD CONSTRAINT "revision_source" CHECK ("annotation_revisions"."source" in ('human','import','legacy','revert'));
