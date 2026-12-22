import { connection, NextResponse, type NextRequest } from "next/server";
import { and, eq } from "drizzle-orm";
import sharp from "sharp";
import { db } from "@/db";
import { gameAttempts } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth/session";
import { getOrCreateDailyChallenge } from "@/lib/games/daily-service";
import { getTodayDateKey } from "@/lib/games/types";

type CoverStage = "1" | "2" | "3" | "clear";

interface CachedBuffer {
  buffer: Buffer;
  expiresAt: number;
}

const CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_SOURCE_CACHE = 6;
const MAX_RENDERED_CACHE = 24;

const sourceCoverCache = new Map<string, CachedBuffer>();
const renderedCoverCache = new Map<string, CachedBuffer>();

function pruneCache(cache: Map<string, CachedBuffer>, maxSize: number, now: number): void {
  for (const [key, entry] of cache.entries()) {
    if (entry.expiresAt <= now) {
      cache.delete(key);
    }
  }
  while (cache.size >= maxSize) {
    const oldestKey = cache.keys().next().value;
    if (!oldestKey) break;
    cache.delete(oldestKey);
  }
}

async function getSourceCoverBuffer(challengeId: string, coverUrl: string): Promise<Buffer | null> {
  const now = Date.now();
  const cached = sourceCoverCache.get(challengeId);
  if (cached && cached.expiresAt > now) {
    return cached.buffer;
  }

  const upstreamRes = await fetch(coverUrl, {
    cache: "no-store",
    signal: AbortSignal.timeout(10000),
  });

  if (!upstreamRes.ok) {
    return null;
  }

  const arrayBuffer = await upstreamRes.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);
  if (buffer.byteLength === 0) {
    return null;
  }

  pruneCache(sourceCoverCache, MAX_SOURCE_CACHE, now);
  sourceCoverCache.set(challengeId, {
    buffer,
    expiresAt: now + CACHE_TTL_MS,
  });

  return buffer;
}

async function renderCoverForStage(
  challengeId: string,
  sourceBuffer: Buffer,
  stage: CoverStage
): Promise<Buffer> {
  const now = Date.now();
  const cacheKey = `${challengeId}:${stage}`;
  const cached = renderedCoverCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return cached.buffer;
  }

  let output: Buffer;

  if (stage === "clear") {
    output = await sharp(sourceBuffer)
      .resize(500, 500, { fit: "cover" })
      .webp({ quality: 82 })
      .toBuffer();
  } else {
    const config =
      stage === "3"
        ? { downscale: 56, blurSigma: 1.8 }
        : stage === "2"
          ? { downscale: 24, blurSigma: 3.2 }
          : { downscale: 12, blurSigma: 5.5 };

    // Materialize the downscaled image first so the subsequent nearest-neighbor
    // upscale creates true server-side pixelation before Gaussian smoothing.
    const pixelated = await sharp(sourceBuffer)
      .resize(config.downscale, config.downscale, { fit: "cover" })
      .png()
      .toBuffer();

    output = await sharp(pixelated)
      .resize(480, 480, {
        fit: "fill",
        kernel: sharp.kernel.nearest,
      })
      .blur(config.blurSigma)
      .webp({ quality: 82 })
      .toBuffer();
  }

  pruneCache(renderedCoverCache, MAX_RENDERED_CACHE, now);
  renderedCoverCache.set(cacheKey, {
    buffer: output,
    expiresAt: now + CACHE_TTL_MS,
  });

  return output;
}

export async function GET(request: NextRequest) {
  await connection();
  try {
    // Always enforce today's challenge date server-side so future covers cannot be probed
    const dateKey = getTodayDateKey();
    const [challenge, user] = await Promise.all([
      getOrCreateDailyChallenge("sleeve", dateKey),
      getCurrentUser(request),
    ]);

    if (!challenge.coverUrl) {
      return NextResponse.json(
        { error: "Daily album cover is temporarily unavailable." },
        {
          status: 503,
          headers: { "Cache-Control": "private, no-store" },
        }
      );
    }

    let stage: CoverStage = "1";

    if (user) {
      const [attempt] = await db
        .select({
          status: gameAttempts.status,
          guesses: gameAttempts.guesses,
        })
        .from(gameAttempts)
        .where(
          and(
            eq(gameAttempts.userId, user.id),
            eq(gameAttempts.challengeId, challenge.id)
          )
        )
        .limit(1);

      if (attempt) {
        const triesUsed = Array.isArray(attempt.guesses) ? attempt.guesses.length : 0;
        if (attempt.status === "won" || attempt.status === "lost") {
          stage = "clear";
        } else if (triesUsed >= 2) {
          stage = "3";
        } else if (triesUsed === 1) {
          stage = "2";
        }
      }
    }

    const sourceBuffer = await getSourceCoverBuffer(challenge.id, challenge.coverUrl);
    if (!sourceBuffer) {
      return NextResponse.json(
        { error: "Failed to load daily album cover." },
        {
          status: 502,
          headers: { "Cache-Control": "private, no-store" },
        }
      );
    }

    const rendered = await renderCoverForStage(challenge.id, sourceBuffer, stage);

    return new NextResponse(new Uint8Array(rendered), {
      status: 200,
      headers: {
        "Content-Type": "image/webp",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error: unknown) {
    if (error && typeof error === "object" && "digest" in error) {
      throw error;
    }
    console.error("[games daily cover GET error]:", error);
    return NextResponse.json(
      { error: "Failed to process daily album cover." },
      {
        status: 500,
        headers: { "Cache-Control": "private, no-store" },
      }
    );
  }
}
