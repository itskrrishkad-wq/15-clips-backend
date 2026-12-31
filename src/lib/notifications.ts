import { Expo, ExpoPushMessage } from "expo-server-sdk";
import prisma from "@/lib/prisma";

const expo = new Expo();

const MAX_ATTEMPTS = 5;
const BATCH_SIZE = 100;

// India Standard Time campaign date.
function getISTDateKey() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());

  const values = Object.fromEntries(
    parts.map((part) => [part.type, part.value]),
  );

  return `${values.year}-${values.month}-${values.day}`;
}

// Create today's campaign and its device delivery records.
async function createDailyCampaign() {
  const dateKey = getISTDateKey();
  const key = `daily:${dateKey}`;

  const campaign = await prisma.notificationCampaign.upsert({
    where: { key },

    update: {},

    create: {
      key,
      title: "Your Daily Reminder",
      body: "Don't forget to check in today!",
    },
  });

  const devices = await prisma.deviceToken.findMany({
    where: {
      isActive: true,
      user: {
        notificationPreference: {
          is: {
            dailyNotifications: true,
          },
        },
      },
    },

    select: {
      id: true,
    },
  });

  await prisma.notificationDelivery.createMany({
    data: devices.map((device) => ({
      campaignId: campaign.id,
      deviceTokenId: device.id,
      status: "PENDING",
    })),

    skipDuplicates: true,
  });

  return campaign;
}

// Atomically claim pending records.
// SKIP LOCKED prevents multiple workers claiming the same records.
async function claimDeliveries(campaignId: string) {
  return prisma.$queryRaw<
    Array<{
      id: string;
      token: string;
      campaignId: string;
      deviceTokenId: string;
    }>
  >`
    WITH claimed AS (
      SELECT id
      FROM "NotificationDelivery"
      WHERE "campaignId" = ${campaignId}
        AND status = 'PENDING'
        AND "nextAttemptAt" <= NOW()
        AND attempts < ${MAX_ATTEMPTS}
      ORDER BY "createdAt" ASC
      LIMIT ${BATCH_SIZE}
      FOR UPDATE SKIP LOCKED
    )
    UPDATE "NotificationDelivery" AS d
    SET
      status = 'SENDING',
      attempts = d.attempts + 1,
      "updatedAt" = NOW()
    FROM claimed
    WHERE d.id = claimed.id
    RETURNING
      d.id,
      d."campaignId",
      d."deviceTokenId",
      (
        SELECT t.token
        FROM "DeviceToken" t
        WHERE t.id = d."deviceTokenId"
      ) AS token
  `;
}

function getRetryDelay(attempt: number) {
  // 1m, 2m, 4m, 8m, 16m
  return Math.min(60_000 * 2 ** (attempt - 1), 30 * 60_000);
}

async function updateFailedDelivery(
  id: string,
  attempts: number,
  error: string,
  permanent = false,
) {
  const shouldRetry = !permanent && attempts < MAX_ATTEMPTS;

  await prisma.notificationDelivery.update({
    where: { id },

    data: {
      status: shouldRetry ? "PENDING" : "FAILED",
      error: error.slice(0, 1000),

      ...(shouldRetry
        ? {
            nextAttemptAt: new Date(Date.now() + getRetryDelay(attempts)),
          }
        : {}),
    },
  });
}

async function sendClaimedDeliveries(campaign: {
  id: string;
  title: string;
  body: string;
}) {
  const claimed = await claimDeliveries(campaign.id);

  if (!claimed.length) {
    return 0;
  }

  const valid = [];

  for (const item of claimed) {
    if (!Expo.isExpoPushToken(item.token)) {
      await updateFailedDelivery(
        item.id,
        MAX_ATTEMPTS,
        "Invalid Expo push token",
        true,
      );
      continue;
    }

    valid.push(item);
  }

  const messages: ExpoPushMessage[] = valid.map((item) => ({
    to: item.token,
    title: campaign.title,
    body: campaign.body,
    sound: "default",
    priority: "high",
    channelId: "daily-reminders",
    data: {
      screen: "/(tabs)",
      campaignId: campaign.id,
    },
  }));

  const chunks = expo.chunkPushNotifications(messages);

  let accepted = 0;
  let offset = 0;

  for (const chunk of chunks) {
    const chunkItems = valid.slice(offset, offset + chunk.length);
    offset += chunk.length;

    try {
      const tickets = await expo.sendPushNotificationsAsync(chunk);

      for (let i = 0; i < tickets.length; i++) {
        const ticket = tickets[i];
        const item = chunkItems[i];

        if (ticket.status === "ok") {
          await prisma.notificationDelivery.update({
            where: { id: item.id },

            data: {
              status: "ACCEPTED",
              expoTicketId: ticket.id,
              sentAt: new Date(),
              error: null,
            },
          });

          accepted++;
        } else {
          const error = ticket.message || "Expo rejected notification";
          const errorCode = ticket.details?.error;

          const permanent =
            errorCode === "DeviceNotRegistered" ||
            errorCode === "InvalidCredentials" ||
            errorCode === "MessageTooBig" ||
            errorCode === "MessageRateExceeded";

          if (errorCode === "DeviceNotRegistered") {
            await prisma.deviceToken.update({
              where: { id: item.deviceTokenId },
              data: { isActive: false },
            });
          }

          await updateFailedDelivery(
            item.id,
            (
              await prisma.notificationDelivery.findUniqueOrThrow({
                where: { id: item.id },
                select: { attempts: true },
              })
            ).attempts,
            `${errorCode ?? "ExpoError"}: ${error}`,
            permanent,
          );
        }
      }
    } catch (error) {
      // If the network failed, the external acceptance state
      // may be unknown. Do not blindly resend this batch.
      console.error("Ambiguous Expo batch failure:", error);

      // Keep these records in SENDING for reconciliation.
      // Never automatically retry an uncertain external send.
    }
  }

  return accepted;
}

export async function runDailyNotificationJob() {
  const campaign = await createDailyCampaign();

  let totalAccepted = 0;

  // Drain all currently eligible records.
  // Each claim is limited to 100 devices.
  while (true) {
    const count = await sendClaimedDeliveries(campaign);

    totalAccepted += count;

    if (count === 0) {
      // There may still be FAILED or SENDING records.
      // We stop when no new records can be processed.
      break;
    }
  }

  const counts = await prisma.notificationDelivery.groupBy({
    by: ["status"],
    where: {
      campaignId: campaign.id,
    },
    _count: {
      id: true,
    },
  });

  const pending =
    counts.find((item) => item.status === "PENDING")?._count.id ?? 0;

  const sending =
    counts.find((item) => item.status === "SENDING")?._count.id ?? 0;

  const failed =
    counts.find((item) => item.status === "FAILED")?._count.id ?? 0;

  const accepted =
    counts.find((item) => item.status === "ACCEPTED")?._count.id ?? 0;

  const delivered =
    counts.find((item) => item.status === "DELIVERED")?._count.id ?? 0;

  await prisma.notificationCampaign.update({
    where: { id: campaign.id },

    data: {
      status: pending > 0 || sending > 0 ? "PROCESSING" : "COMPLETED",

      completedAt: pending === 0 && sending === 0 ? new Date() : null,
    },
  });

  return {
    campaignId: campaign.id,
    totalAccepted,
    pending,
    sending,
    accepted,
    delivered,
    failed,
  };
}
