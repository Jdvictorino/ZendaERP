CREATE TABLE "account_totp" (
    "userId" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "secret" TEXT NOT NULL,
    "lastStep" INTEGER NOT NULL,
    "recoveryDigests" TEXT[] NOT NULL,
    "challengeDigest" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "attemptsUntil" TIMESTAMP(3),
    CONSTRAINT "account_totp_pkey" PRIMARY KEY ("userId"),
    CONSTRAINT "account_totp_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
