CREATE TYPE "public"."rejection_status" AS ENUM('PENDING', 'APPROVED', 'DISMISSED');--> statement-breakpoint
CREATE TABLE "admin_actions" (
	"id" serial PRIMARY KEY NOT NULL,
	"adminId" integer NOT NULL,
	"action" varchar(100) NOT NULL,
	"targetId" integer NOT NULL,
	"details" text,
	"timestamp" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "deal_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"dealId" integer NOT NULL,
	"fromStatus" varchar(50) NOT NULL,
	"toStatus" varchar(50) NOT NULL,
	"actorId" integer,
	"reason" text,
	"timestamp" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "image_vision_cache" (
	"id" serial PRIMARY KEY NOT NULL,
	"imageHash" varchar(64) NOT NULL,
	"safe" integer NOT NULL,
	"reason" text,
	"confidenceScores" text,
	"createdAt" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "image_vision_cache_imageHash_unique" UNIQUE("imageHash")
);
--> statement-breakpoint
CREATE TABLE "item_rejections" (
	"id" serial PRIMARY KEY NOT NULL,
	"userId" integer NOT NULL,
	"title" varchar(255) NOT NULL,
	"description" text,
	"amount" numeric(10, 2),
	"imageUrl" text,
	"category" varchar(100),
	"condition" "condition" DEFAULT 'Good',
	"reason" text NOT NULL,
	"confidenceScores" text,
	"status" "rejection_status" DEFAULT 'PENDING' NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL,
	"updatedAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_pin_failures" (
	"id" serial PRIMARY KEY NOT NULL,
	"userId" integer NOT NULL,
	"failureCount" integer DEFAULT 0 NOT NULL,
	"resetAt" timestamp NOT NULL,
	CONSTRAINT "user_pin_failures_userId_unique" UNIQUE("userId")
);
--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "whatsappOtp" SET DATA TYPE varchar(64);--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "emailOtp" SET DATA TYPE varchar(64);--> statement-breakpoint
ALTER TABLE "deals" ADD COLUMN "disputeCount" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "deletedAt" timestamp;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "trustScore" numeric(5, 2) DEFAULT '5.00' NOT NULL;--> statement-breakpoint
ALTER TABLE "admin_actions" ADD CONSTRAINT "admin_actions_adminId_users_id_fk" FOREIGN KEY ("adminId") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deal_events" ADD CONSTRAINT "deal_events_dealId_deals_id_fk" FOREIGN KEY ("dealId") REFERENCES "public"."deals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deal_events" ADD CONSTRAINT "deal_events_actorId_users_id_fk" FOREIGN KEY ("actorId") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_rejections" ADD CONSTRAINT "item_rejections_userId_users_id_fk" FOREIGN KEY ("userId") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_pin_failures" ADD CONSTRAINT "user_pin_failures_userId_users_id_fk" FOREIGN KEY ("userId") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "deals_buyerId_status_idx" ON "deals" USING btree ("buyerId","status");--> statement-breakpoint
CREATE INDEX "deals_sellerId_status_idx" ON "deals" USING btree ("sellerId","status");--> statement-breakpoint
CREATE INDEX "item_reports_status_idx" ON "item_reports" USING btree ("status");--> statement-breakpoint
CREATE INDEX "items_sellerId_status_idx" ON "items" USING btree ("sellerId","status");--> statement-breakpoint
CREATE INDEX "items_category_status_createdAt_idx" ON "items" USING btree ("category","status","createdAt");