CREATE INDEX "chat_history" ON "messages" ("dealId", "createdAt", id);
--> statement-breakpoint
CREATE INDEX "inventory_history" ON "items" ("sellerId", "createdAt", id);
--> statement-breakpoint
CREATE INDEX "sale_history" ON "deals" ("sellerId", "createdAt", id);
--> statement-breakpoint
CREATE INDEX "purchase_history" ON "deals" ("buyerId", "createdAt", id);
--> statement-breakpoint
CREATE INDEX "recipient_history" ON "reviews" ("revieweeId", "createdAt", id);
