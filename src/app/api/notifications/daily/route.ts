import { runDailyNotificationJob } from "@/lib/notifications";
import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(req: NextRequest) {
  const authorization = req.headers.get("authorization");

  console.log({ authorization });

  if (
    !process.env.CRON_SECRET ||
    authorization !== `Bearer ${process.env.CRON_SECRET}`
  ) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const result = await runDailyNotificationJob();

    console.log("Daily notification result:", result);

    return NextResponse.json({
      success: true,
      ...result,
    });
  } catch (error) {
    console.error("Daily notification job failed:", error);

    return NextResponse.json(
      { error: "Notification job failed" },
      { status: 500 },
    );
  }
}
