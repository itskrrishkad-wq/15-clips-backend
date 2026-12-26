/*
  Warnings:

  - You are about to drop the column `userId` on the `NotificationDelivery` table. All the data in the column will be lost.

*/
-- DropForeignKey
ALTER TABLE "NotificationDelivery" DROP CONSTRAINT "NotificationDelivery_userId_fkey";

-- AlterTable
ALTER TABLE "NotificationDelivery" DROP COLUMN "userId";

-- AddForeignKey
ALTER TABLE "NotificationDelivery" ADD CONSTRAINT "NotificationDelivery_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "NotificationCampaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;
