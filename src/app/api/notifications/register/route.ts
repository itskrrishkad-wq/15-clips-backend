import { NextRequest, NextResponse } from "next/server";
import { Expo } from "expo-server-sdk";

// import { getAuthenticatedUser } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { verifyAccessToken } from "@/lib/auth";

export async function POST(req: NextRequest) {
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

    const { token, platform } = await req.json();

    console.log({ decoded, token, platform });
    if (
      typeof token !== "string" ||
      !Expo.isExpoPushToken(token) ||
      !["android", "ios"].includes(platform)
    ) {
      return NextResponse.json(
        { error: "Invalid device token or platform" },
        { status: 400 },
      );
    }

    const device = await prisma.deviceToken.upsert({
      where: {
        token,
      },

      update: {
        userId: decoded.id,
        platform,
        isActive: true,
      },

      create: {
        userId: decoded.id,
        token,
        platform,
        isActive: true,
      },
    });

    // Create default notification preference if absent.
    await prisma.notificationPreference.upsert({
      where: {
        userId: decoded.id,
      },

      update: {},

      create: {
        userId: decoded.id,
        dailyNotifications: true,
      },
    });

    return NextResponse.json({
      success: true,
      deviceId: device.id,
    });
  } catch (error) {
    console.error("Device registration error:", error);

    return NextResponse.json(
      { error: "Unable to register device" },
      { status: 500 },
    );
  }
}
