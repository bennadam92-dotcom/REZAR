-- AlterTable
ALTER TABLE "calls" ADD COLUMN     "transfer_reason" TEXT,
ADD COLUMN     "transfer_timeout_sec" INTEGER,
ADD COLUMN     "transfer_to_e164" TEXT;
