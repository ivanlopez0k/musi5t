import { NextResponse, type NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth/session";
import {
  GameAlreadyCompletedError,
  GameValidationError,
  submitDailyGuess,
} from "@/lib/games/daily-service";
import { isGameType } from "@/lib/games/types";

const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store",
};

export async function POST(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json(
        { error: "Authentication required to submit a guess." },
        { status: 401, headers: NO_STORE_HEADERS }
      );
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON request body." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    if (!body || typeof body !== "object") {
      return NextResponse.json(
        { error: "Request body must be a JSON object." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const payload = body as Record<string, unknown>;
    if (!isGameType(payload.gameType)) {
      return NextResponse.json(
        { error: "Invalid gameType. Expected 'needle' or 'sleeve'." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const skip = payload.skip === true;
    const title = typeof payload.title === "string" ? payload.title : undefined;
    const artist = typeof payload.artist === "string" ? payload.artist : undefined;

    if (!skip && (!title || title.trim().length === 0)) {
      return NextResponse.json(
        { error: "A guess title is required unless skipping." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const updatedState = await submitDailyGuess(user.id, payload.gameType, {
      title,
      artist,
      skip,
    });

    return NextResponse.json(updatedState, { headers: NO_STORE_HEADERS });
  } catch (error: unknown) {
    if (error && typeof error === "object" && "digest" in error) {
      throw error;
    }
    if (error instanceof GameValidationError) {
      return NextResponse.json(
        { error: error.message },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }
    if (error instanceof GameAlreadyCompletedError) {
      return NextResponse.json(
        { error: error.message },
        { status: 409, headers: NO_STORE_HEADERS }
      );
    }
    console.error("[games daily guess POST error]:", error);
    return NextResponse.json(
      { error: "Failed to process your guess." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
