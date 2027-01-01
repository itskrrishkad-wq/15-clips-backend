// import { verifyRefreshToken, signAccessToken } from "@/lib/auth";

// export async function POST(req: Request) {
//   const { refreshToken } = await req.json();

//   try {
//     console.log({ refreshToken });
//     const decoded: any = verifyRefreshToken(refreshToken);

//     const newAccessToken = signAccessToken(decoded.userId);

//     console.log({ newAccessToken });
//     return Response.json({ accessToken: newAccessToken });
//   } catch (e) {
//     return Response.json({ error: "Invalid refresh token" }, { status: 401 });
//   }
// }

import { verifyRefreshToken, signAccessToken } from "@/lib/auth";

export async function POST(req: Request) {
  try {
    const { refreshToken } = await req.json();

    if (!refreshToken) {
      return Response.json({ error: "Refresh token missing" }, { status: 400 });
    }

    const decoded = verifyRefreshToken(refreshToken);

    const newAccessToken = signAccessToken(decoded.id);

    return Response.json({
      accessToken: newAccessToken,
    });
  } catch (error) {
    console.error("[AUTH] Refresh token verification failed:", error);

    return Response.json({ error: "Invalid refresh token" }, { status: 401 });
  }
}
