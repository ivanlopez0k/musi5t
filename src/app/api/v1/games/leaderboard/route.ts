import { connection, NextResponse, type NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth/session";
import { getGameLeaderboard } from "@/lib/games/daily-service";

const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store",
};

export async function GET(request: NextRequest) {
  await connection();
  try {
    const user = await getCurrentUser(request);
    const currentUserId = user?.id ?? null;

    const [needle, sleeve] = await Promise.all([
      getGameLeaderboard("needle", currentUserId),
      getGameLeaderboard("sleeve", currentUserId),
    ]);

    return NextResponse.json(
      { needle, sleeve },
      { headers: NO_STORE_HEADERS }
    );
  } catch (error: unknown) {
    if (error && typeof error === "object" && "digest" in error) {
      throw error;
    }
    console.error("[games leaderboard GET error]:", error);
    return NextResponse.json(
      { error: "Failed to load the streak leaderboard." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
