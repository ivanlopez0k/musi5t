import { NextResponse, type NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth/session";
import {
  GameAlreadySharedError,
  GameValidationError,
  shareDailyGameResultToFeed,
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
        { error: "Authentication required to share your result." },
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

    if (payload.note !== undefined && typeof payload.note !== "string") {
      return NextResponse.json(
        { error: "Note must be a string." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const result = await shareDailyGameResultToFeed(
      user.id,
      payload.gameType,
      payload.note
    );

    return NextResponse.json(result, {
      status: 201,
      headers: NO_STORE_HEADERS,
    });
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
    if (error instanceof GameAlreadySharedError) {
      return NextResponse.json(
        { error: error.message, alreadyShared: true },
        { status: 409, headers: NO_STORE_HEADERS }
      );
    }
    console.error("[games daily share POST error]:", error);
    return NextResponse.json(
      { error: "Failed to share your daily result to the feed." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
