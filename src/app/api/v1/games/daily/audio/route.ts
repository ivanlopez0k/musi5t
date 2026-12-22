import { connection, NextResponse, type NextRequest } from "next/server";
import {
  getOrCreateDailyChallenge,
  resolveFreshPreviewUrl,
} from "@/lib/games/daily-service";
import { getTodayDateKey } from "@/lib/games/types";

interface CachedAudio {
  buffer: Buffer;
  contentType: string;
  expiresAt: number;
}

const AUDIO_CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_CACHE_ENTRIES = 6;
const audioCache = new Map<string, CachedAudio>();

function pruneAudioCache(now: number): void {
  for (const [key, value] of audioCache.entries()) {
    if (value.expiresAt <= now) {
      audioCache.delete(key);
    }
  }
  while (audioCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = audioCache.keys().next().value;
    if (!oldestKey) break;
    audioCache.delete(oldestKey);
  }
}

function normalizeAudioContentType(
  upstreamType: string | null,
  fallbackType: string
): string {
  const lower = (upstreamType || "").split(";")[0].trim().toLowerCase();
  if (
    lower === "audio/mpeg" ||
    lower === "audio/mp4" ||
    lower === "audio/x-m4a" ||
    lower === "audio/aac" ||
    lower === "audio/ogg" ||
    lower === "audio/webm"
  ) {
    return lower === "audio/x-m4a" ? "audio/mp4" : lower;
  }
  return fallbackType;
}

function stripMp3Tags(input: Buffer): Buffer {
  let start = 0;
  let end = input.byteLength;

  // Strip leading ID3v2 tag(s) if present ("ID3" header + 4-byte synchsafe size + optional 10-byte footer)
  while (
    start + 10 <= end &&
    input[start] === 0x49 &&
    input[start + 1] === 0x44 &&
    input[start + 2] === 0x33
  ) {
    const b6 = input[start + 6];
    const b7 = input[start + 7];
    const b8 = input[start + 8];
    const b9 = input[start + 9];

    if (((b6 | b7 | b8 | b9) & 0x80) !== 0) {
      break;
    }

    const flags = input[start + 5];
    const tagSize = (b6 << 21) | (b7 << 14) | (b8 << 7) | b9;
    const footerSize = (flags & 0x10) !== 0 ? 10 : 0;
    const totalTagBytes = 10 + tagSize + footerSize;

    if (totalTagBytes <= 0 || start + totalTagBytes > end) {
      break;
    }

    start += totalTagBytes;
  }

  // Strip trailing 128-byte ID3v1 tag if present ("TAG")
  if (
    end - start >= 128 &&
    input[end - 128] === 0x54 &&
    input[end - 127] === 0x41 &&
    input[end - 126] === 0x47
  ) {
    end -= 128;
  }

  if (start === 0 && end === input.byteLength) {
    return input;
  }
  if (end <= start) {
    return input;
  }
  return Buffer.from(input.subarray(start, end));
}

function scrubMp4Boxes(
  buf: Buffer,
  rangeStart: number,
  rangeEnd: number,
  depth: number
): void {
  if (depth > 4) return;

  let offset = rangeStart;
  while (offset + 8 <= rangeEnd) {
    const size32 = buf.readUInt32BE(offset);
    const boxType = buf.subarray(offset + 4, offset + 8).toString("latin1");

    let headerSize = 8;
    let boxSize: number;

    if (size32 === 0) {
      boxSize = rangeEnd - offset;
    } else if (size32 === 1) {
      if (offset + 16 > rangeEnd) break;
      const largeSize = buf.readBigUInt64BE(offset + 8);
      if (largeSize < BigInt(16) || largeSize > BigInt(rangeEnd - offset)) break;
      headerSize = 16;
      boxSize = Number(largeSize);
    } else {
      if (size32 < 8 || offset + size32 > rangeEnd) break;
      boxSize = size32;
    }

    const boxEnd = offset + boxSize;

    if (boxType === "udta" || boxType === "meta") {
      // Rewrite metadata container as a valid "free" box and zero-fill its payload
      // so total file size and stco/co64 sample chunk offsets remain 100% valid.
      buf.write("free", offset + 4, 4, "ascii");
      buf.fill(0, offset + headerSize, boxEnd);
    } else if (boxType === "moov" || boxType === "trak") {
      scrubMp4Boxes(buf, offset + headerSize, boxEnd, depth + 1);
    }

    offset = boxEnd;
  }
}

function sanitizeAudioBuffer(input: Buffer, contentType: string): Buffer {
  const hasFtypHeader =
    input.byteLength >= 8 &&
    input[4] === 0x66 &&
    input[5] === 0x74 &&
    input[6] === 0x79 &&
    input[7] === 0x70;

  if (
    hasFtypHeader ||
    contentType === "audio/mp4" ||
    contentType === "audio/aac"
  ) {
    const copy = Buffer.from(input);
    scrubMp4Boxes(copy, 0, copy.byteLength, 0);
    return copy;
  }

  const hasId3Header =
    input.byteLength >= 10 &&
    input[0] === 0x49 &&
    input[1] === 0x44 &&
    input[2] === 0x33;

  const hasId3v1Footer =
    input.byteLength >= 128 &&
    input[input.byteLength - 128] === 0x54 &&
    input[input.byteLength - 127] === 0x41 &&
    input[input.byteLength - 126] === 0x47;

  if (contentType === "audio/mpeg" || hasId3Header || hasId3v1Footer) {
    return stripMp3Tags(input);
  }

  return input;
}

function parseByteRange(
  rangeHeader: string,
  totalLength: number
): { start: number; end: number } | null {
  const trimmed = rangeHeader.trim();
  if (!trimmed.toLowerCase().startsWith("bytes=")) {
    return null;
  }

  const firstRange = trimmed.slice(6).split(",")[0]?.trim();
  if (!firstRange) return null;

  const dashIdx = firstRange.indexOf("-");
  if (dashIdx === -1) return null;

  const startPart = firstRange.slice(0, dashIdx).trim();
  const endPart = firstRange.slice(dashIdx + 1).trim();

  if (startPart === "") {
    const suffixLength = Number.parseInt(endPart, 10);
    if (!Number.isFinite(suffixLength) || suffixLength <= 0) return null;
    const start = Math.max(0, totalLength - suffixLength);
    return { start, end: totalLength - 1 };
  }

  const start = Number.parseInt(startPart, 10);
  if (!Number.isFinite(start) || start < 0 || start >= totalLength) {
    return null;
  }

  if (endPart === "") {
    return { start, end: totalLength - 1 };
  }

  const parsedEnd = Number.parseInt(endPart, 10);
  if (!Number.isFinite(parsedEnd) || parsedEnd < start) {
    return null;
  }

  return {
    start,
    end: Math.min(parsedEnd, totalLength - 1),
  };
}

export async function GET(request: NextRequest) {
  await connection();
  const rangeHeader = request.headers.get("range");
  try {
    // Always enforce today's challenge date server-side so future dates cannot be probed
    const dateKey = getTodayDateKey();
    const challenge = await getOrCreateDailyChallenge("needle", dateKey);

    const now = Date.now();
    let cached = audioCache.get(challenge.id);
    if (cached && cached.expiresAt <= now) {
      audioCache.delete(challenge.id);
      cached = undefined;
    }

    if (!cached) {
      const resolved = await resolveFreshPreviewUrl(
        challenge.targetArtist,
        challenge.targetTitle
      );

      if (!resolved) {
        return NextResponse.json(
          { error: "Audio preview is temporarily unavailable." },
          {
            status: 503,
            headers: { "Cache-Control": "private, no-store" },
          }
        );
      }

      const upstreamRes = await fetch(resolved.url, {
        cache: "no-store",
        signal: AbortSignal.timeout(10000),
      });

      if (!upstreamRes.ok) {
        return NextResponse.json(
          { error: "Failed to fetch audio preview." },
          {
            status: 502,
            headers: { "Cache-Control": "private, no-store" },
          }
        );
      }

      const arrayBuffer = await upstreamRes.arrayBuffer();
      const rawBuffer = Buffer.from(arrayBuffer);

      if (rawBuffer.byteLength === 0) {
        return NextResponse.json(
          { error: "Received empty audio preview." },
          {
            status: 502,
            headers: { "Cache-Control": "private, no-store" },
          }
        );
      }

      const contentType = normalizeAudioContentType(
        upstreamRes.headers.get("content-type"),
        resolved.contentType
      );

      const buffer = sanitizeAudioBuffer(rawBuffer, contentType);

      pruneAudioCache(now);
      cached = {
        buffer,
        contentType,
        expiresAt: now + AUDIO_CACHE_TTL_MS,
      };
      audioCache.set(challenge.id, cached);
    }

    const totalLength = cached.buffer.byteLength;

    if (rangeHeader) {
      const parsed = parseByteRange(rangeHeader, totalLength);
      if (!parsed) {
        return new NextResponse(null, {
          status: 416,
          headers: {
            "Content-Range": `bytes */${totalLength}`,
            "Accept-Ranges": "bytes",
            "Cache-Control": "private, no-store",
          },
        });
      }

      const chunk = cached.buffer.subarray(parsed.start, parsed.end + 1);
      return new NextResponse(new Uint8Array(chunk), {
        status: 206,
        headers: {
          "Content-Type": cached.contentType,
          "Content-Range": `bytes ${parsed.start}-${parsed.end}/${totalLength}`,
          "Accept-Ranges": "bytes",
          "Content-Length": String(chunk.byteLength),
          "Cache-Control": "private, no-store",
        },
      });
    }

    return new NextResponse(new Uint8Array(cached.buffer), {
      status: 200,
      headers: {
        "Content-Type": cached.contentType,
        "Accept-Ranges": "bytes",
        "Content-Length": String(totalLength),
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error: unknown) {
    if (error && typeof error === "object" && "digest" in error) {
      throw error;
    }
    console.error("[games daily audio GET error]:", error);
    return NextResponse.json(
      { error: "Failed to stream daily audio clip." },
      {
        status: 500,
        headers: { "Cache-Control": "private, no-store" },
      }
    );
  }
}
