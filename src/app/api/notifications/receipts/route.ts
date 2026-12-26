import { NextRequest, NextResponse } from "next/server";
import { Expo } from "expo-server-sdk";

import prisma from "@/lib/prisma";

export const runtime = "nodejs";

const expo = new Expo();

export async function POST(req: NextRequest) {
  const authorization = req.headers.get("authorization");

  if (
    !process.env.CRON_SECRET ||
    authorization !== `Bearer ${process.env.CRON_SECRET}`
  ) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const cutoff = new Date(Date.now() - 15 * 60 * 1000);

    const deliveries = await prisma.notificationDelivery.findMany({
      where: {
        status: "ACCEPTED",
        sentAt: {
          lte: cutoff,
        },
        receiptCheckedAt: null,
        expoTicketId: {
          not: null,
        },
      },

      select: {
        id: true,
        expoTicketId: true,
        deviceTokenId: true,
      },

      take: 1000,

      orderBy: {
        sentAt: "asc",
      },
    });

    const ticketIds = deliveries
      .map((item) => item.expoTicketId)
      .filter((id): id is string => Boolean(id));

    if (!ticketIds.length) {
      return NextResponse.json({
        success: true,
        checked: 0,
      });
    }

    const receipts = await expo.getPushNotificationReceiptsAsync(ticketIds);

    let delivered = 0;
    let failed = 0;
    let waiting = 0;

    for (const item of deliveries) {
      const ticketId = item.expoTicketId!;

      const receipt = receipts[ticketId];

      // A missing receipt can mean Expo hasn't generated it yet.
      // Leave it eligible for the next receipt check.
      if (!receipt) {
        waiting++;
        continue;
      }

      if (receipt.status === "ok") {
        await prisma.notificationDelivery.update({
          where: {
            id: item.id,
          },

          data: {
            status: "DELIVERED",
            deliveredAt: new Date(),
            receiptCheckedAt: new Date(),
            error: null,
          },
        });

        delivered++;
      } else {
        const errorCode = receipt.details?.error;

        await prisma.notificationDelivery.update({
          where: {
            id: item.id,
          },

          data: {
            status: "FAILED",
            receiptCheckedAt: new Date(),
            error: `${errorCode ?? "ReceiptError"}: ${
              receipt.message ?? "Push receipt failed"
            }`,
          },
        });

        if (errorCode === "DeviceNotRegistered") {
          await prisma.deviceToken.update({
            where: {
              id: item.deviceTokenId,
            },

            data: {
              isActive: false,
            },
          });
        }

        failed++;
      }
    }

    return NextResponse.json({
      success: true,
      checked: ticketIds.length,
      delivered,
      failed,
      waiting,
    });
  } catch (error) {
    console.error("Receipt processing error:", error);

    return NextResponse.json(
      { error: "Receipt processing failed" },
      { status: 500 },
    );
  }
}
