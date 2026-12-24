CREATE TABLE "media_assets" (
	"id" varchar(36) PRIMARY KEY NOT NULL,
	"ownerId" integer,
	"storage" text NOT NULL,
	"url" text,
	"approved" integer NOT NULL,
	"reason" text,
	"confidenceScores" text,
	"unusedSince" timestamp with time zone DEFAULT now(),
	"deleting" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "media_assets_url_unique" UNIQUE("url")
);
--> statement-breakpoint
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_ownerId_users_id_fk" FOREIGN KEY ("ownerId") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "media_cleanup_idx" ON "media_assets" USING btree ("unusedSince");