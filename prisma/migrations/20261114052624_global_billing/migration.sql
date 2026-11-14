/*
  Warnings:

  - You are about to drop the `BillingConfig` table. If the table is not empty, all the data it contains will be lost.

*/
-- CreateEnum
CREATE TYPE "BillingPeriod" AS ENUM ('MINUTE', 'HOUR', 'DAY');

-- DropForeignKey
ALTER TABLE "BillingConfig" DROP CONSTRAINT "BillingConfig_userId_fkey";

-- DropTable
DROP TABLE "BillingConfig";

-- CreateTable
CREATE TABLE "BillingSettings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "amountKobo" INTEGER NOT NULL DEFAULT 100,
    "period" "BillingPeriod" NOT NULL DEFAULT 'MINUTE',
    "windowStart" INTEGER,
    "windowEnd" INTEGER,
    "timezone" TEXT NOT NULL DEFAULT 'Africa/Lagos',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BillingSettings_pkey" PRIMARY KEY ("id")
);
