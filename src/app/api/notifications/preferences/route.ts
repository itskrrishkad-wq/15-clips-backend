import { NextRequest, NextResponse } from "next/server";

import prisma from "@/lib/prisma";
import { verifyAccessToken } from "@/lib/auth";

export async function PATCH(req: NextRequest) {
  try {
    const authHeader = req.headers.get("authorization");

    if (!authHeader) {
      return Response.json(
        {
          success: false,
          message: "No authorization header",
        },
        { status: 401 },
      );
    }

    const accessToken = authHeader.replace("Bearer ", "");

    console.log({ accessToken });

    if (!accessToken) {
      return NextResponse.json({
        success: false,
        message: "missing important fields",
      });
    }

    const decoded = verifyAccessToken(accessToken);

    const { dailyNotifications } = await req.json();

    if (typeof dailyNotifications !== "boolean") {
      return NextResponse.json(
        { error: "Invalid preference" },
        { status: 400 },
      );
    }

    const preference = await prisma.notificationPreference.upsert({
      where: {
        userId: decoded.id,
      },

      update: {
        dailyNotifications,
      },

      create: {
        userId: decoded.id,
        dailyNotifications,
      },
    });

    return NextResponse.json({
      success: true,
      dailyNotifications: preference.dailyNotifications,
    });
  } catch (error) {
    console.error(error);

    return NextResponse.json(
      { error: "Unable to update preferences" },
      { status: 500 },
    );
  }
}
