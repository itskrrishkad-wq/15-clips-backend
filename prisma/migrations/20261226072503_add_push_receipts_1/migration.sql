-- AlterTable
ALTER TABLE "NotificationDelivery" ADD COLUMN     "receiptCheckedAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "NotificationDelivery_status_sentAt_idx" ON "NotificationDelivery"("status", "sentAt");
