ALTER TABLE "branches" ADD COLUMN "publicQueueToken" TEXT;
CREATE UNIQUE INDEX "branches_publicQueueToken_key" ON "branches"("publicQueueToken");
