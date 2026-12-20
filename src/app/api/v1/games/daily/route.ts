import { connection, NextResponse, type NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth/session";
import { getDailyGameStateForUser } from "@/lib/games/daily-service";
import {
  getChallengeNumber,
  getSecondsUntilNextReset,
  getTodayDateKey,
} from "@/lib/games/types";

const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store",
};

export async function GET(request: NextRequest) {
  await connection();
  try {
    const user = await getCurrentUser(request);
    const dateKey = getTodayDateKey();
    const challengeNumber = getChallengeNumber(dateKey);
    const secondsUntilReset = getSecondsUntilNextReset();

    const [needle, sleeve] = await Promise.all([
      getDailyGameStateForUser("needle", user?.id ?? null, dateKey),
      getDailyGameStateForUser("sleeve", user?.id ?? null, dateKey),
    ]);

    return NextResponse.json(
      {
        dateKey,
        challengeNumber,
        secondsUntilReset,
        authenticated: Boolean(user),
        needle,
        sleeve,
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch (error: unknown) {
    if (error && typeof error === "object" && "digest" in error) {
      throw error;
    }
    console.error("[games daily GET error]:", error);
    return NextResponse.json(
      { error: "Failed to load today's daily challenges." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
