import { createHash } from "crypto";
import { and, desc, eq, gt, inArray, isNull, like, sql } from "drizzle-orm";
import { db } from "@/db";
import { dailyChallenges, gameAttempts, posts, userGameStats, users } from "@/db/schema";
import { searchAlbums, searchSongs } from "@/lib/catalog/musicbrainz";
import {
  CURATED_NEEDLE_POOL,
  CURATED_SLEEVE_POOL,
  type CuratedPoolEntry,
} from "./curated-pool";
import { isGuessCorrect, normalizeForMatch } from "./matching";
import {
  MAX_TRIES,
  computeStreakTier,
  getChallengeNumber,
  getPreviousDateKey,
  getTodayDateKey,
  getUnlockedNeedleSeconds,
  normalizeStreakTier,
  type DailyGameClientState,
  type DailyGameSolution,
  type GameGuess,
  type GameLeaderboardData,
  type GameLeaderboardEntry,
  type GameStatus,
  type GameType,
  type UserGameStatSummary,
  type UserVisibleBadges,
} from "./types";

const MAX_RESOLUTION_ATTEMPTS = 8;
const EXTERNAL_FETCH_TIMEOUT_MS = 7000;

const SPAM_KEYWORDS = [
  "karaoke",
  "tribute to",
  "originally performed by",
  "in the style of",
  "8-bit",
  "lullaby renditions",
  "piano tribute",
  "string quartet tribute",
  "backing track",
  "made famous by",
];

interface DeezerTrackSearchItem {
  id?: number;
  title?: string;
  title_short?: string;
  preview?: string;
  artist?: {
    name?: string;
  };
  album?: {
    cover_xl?: string;
    cover_big?: string;
    cover_medium?: string;
  };
}

interface ItunesSongSearchItem {
  wrapperType?: string;
  kind?: string;
  trackName?: string;
  artistName?: string;
  previewUrl?: string;
  artworkUrl100?: string;
}

interface ItunesAlbumSearchItem {
  wrapperType?: string;
  collectionType?: string;
  artistName?: string;
  collectionName?: string;
  artworkUrl100?: string;
  releaseDate?: string;
}

interface DeezerAlbumSearchItem {
  title?: string;
  artist?: {
    name?: string;
  };
  cover_xl?: string;
  cover_big?: string;
  cover_medium?: string;
  release_date?: string;
}

export class GameValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GameValidationError";
  }
}

export class GameAlreadyCompletedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GameAlreadyCompletedError";
  }
}

export class GameAlreadySharedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GameAlreadySharedError";
  }
}

export type DailyChallengeRecord = typeof dailyChallenges.$inferSelect;

function isSpamTrack(artist: string, title: string): boolean {
  const combined = `${artist} ${title}`.toLowerCase();
  return SPAM_KEYWORDS.some((keyword) => combined.includes(keyword));
}

function isRealRemoteCoverUrl(url: string | null | undefined): url is string {
  if (!url) return false;
  const trimmed = url.trim();
  if (!trimmed.startsWith("http://") && !trimmed.startsWith("https://")) {
    return false;
  }
  return !trimmed.includes("vinyl_player.webp");
}

function artistRoughlyMatches(candidateArtist: string, targetArtist: string): boolean {
  const candNorm = normalizeForMatch(candidateArtist);
  const targetNorm = normalizeForMatch(targetArtist);
  if (!candNorm || !targetNorm) return false;
  return (
    candNorm === targetNorm ||
    candNorm.includes(targetNorm) ||
    targetNorm.includes(candNorm)
  );
}

function titleRoughlyMatches(candidateTitle: string, targetTitle: string): boolean {
  const candNorm = normalizeForMatch(candidateTitle);
  const targetNorm = normalizeForMatch(targetTitle);
  if (!candNorm || !targetNorm) return false;
  return (
    candNorm === targetNorm ||
    candNorm.includes(targetNorm) ||
    targetNorm.includes(candNorm)
  );
}

function deterministicStartIndex(seed: string, poolSize: number): number {
  const digest = createHash("sha256").update(seed).digest();
  return digest.readUInt32BE(0) % poolSize;
}

function buildEmptyStatSummary(gameType: GameType): UserGameStatSummary {
  return {
    gameType,
    currentStreak: 0,
    bestStreak: 0,
    totalPlayed: 0,
    totalWon: 0,
    winRate: 0,
    lastWonDate: null,
    highestTier: 0,
  };
}

function formatStatSummary(
  gameType: GameType,
  row: typeof userGameStats.$inferSelect | undefined
): UserGameStatSummary {
  if (!row) {
    return buildEmptyStatSummary(gameType);
  }
  const todayKey = getTodayDateKey();
  const previousKey = getPreviousDateKey(todayKey);
  const activeCurrentStreak =
    row.lastWonDate === todayKey || row.lastWonDate === previousKey
      ? row.currentStreak
      : 0;
  const winRate =
    row.totalPlayed > 0 ? Math.round((row.totalWon / row.totalPlayed) * 100) : 0;
  return {
    gameType,
    currentStreak: activeCurrentStreak,
    bestStreak: row.bestStreak,
    totalPlayed: row.totalPlayed,
    totalWon: row.totalWon,
    winRate,
    lastWonDate: row.lastWonDate ?? null,
    highestTier: normalizeStreakTier(row.highestTier),
  };
}

interface PreviewResolution extends ResolvedPreview {
  coverUrl?: string | null;
}

export interface ResolvedPreview {
  url: string;
  contentType: string;
}

async function resolvePreviewWithMeta(
  artist: string,
  title: string
): Promise<PreviewResolution | null> {
  const query = `${artist} ${title}`.trim();
  if (!query) return null;

  // 1. Try Deezer first (MP3 30s previews)
  try {
    const deezerUrl = `https://api.deezer.com/search?q=${encodeURIComponent(query)}&limit=8`;
    const deezerRes = await fetch(deezerUrl, {
      cache: "no-store",
      signal: AbortSignal.timeout(EXTERNAL_FETCH_TIMEOUT_MS),
    });

    if (deezerRes.ok) {
      const deezerJson = (await deezerRes.json()) as {
        data?: DeezerTrackSearchItem[];
      };
      const items = Array.isArray(deezerJson.data)
        ? deezerJson.data.filter(
            (item) =>
              typeof item.preview === "string" &&
              item.preview.trim().length > 0 &&
              !isSpamTrack(item.artist?.name ?? "", item.title ?? "")
          )
        : [];

      const bestMatch =
        items.find(
          (item) =>
            artistRoughlyMatches(item.artist?.name ?? "", artist) &&
            titleRoughlyMatches(item.title_short ?? item.title ?? "", title)
        ) ??
        items.find((item) => artistRoughlyMatches(item.artist?.name ?? "", artist)) ??
        items[0];

      if (bestMatch?.preview) {
        const cover =
          bestMatch.album?.cover_xl ??
          bestMatch.album?.cover_big ??
          bestMatch.album?.cover_medium ??
          null;
        return {
          url: bestMatch.preview.trim(),
          contentType: "audio/mpeg",
          coverUrl: isRealRemoteCoverUrl(cover) ? cover : null,
        };
      }
    }
  } catch {
    // Fall through to iTunes fallback
  }

  // 2. Fallback to iTunes Search API (M4A/AAC 30s previews)
  try {
    const itunesUrl = `https://itunes.apple.com/search?term=${encodeURIComponent(
      query
    )}&entity=song&limit=8`;
    const itunesRes = await fetch(itunesUrl, {
      cache: "no-store",
      signal: AbortSignal.timeout(EXTERNAL_FETCH_TIMEOUT_MS),
    });

    if (itunesRes.ok) {
      const itunesJson = (await itunesRes.json()) as {
        results?: ItunesSongSearchItem[];
      };
      const items = Array.isArray(itunesJson.results)
        ? itunesJson.results.filter(
            (item) =>
              typeof item.previewUrl === "string" &&
              item.previewUrl.trim().length > 0 &&
              !isSpamTrack(item.artistName ?? "", item.trackName ?? "")
          )
        : [];

      const bestMatch =
        items.find(
          (item) =>
            artistRoughlyMatches(item.artistName ?? "", artist) &&
            titleRoughlyMatches(item.trackName ?? "", title)
        ) ??
        items.find((item) => artistRoughlyMatches(item.artistName ?? "", artist)) ??
        items[0];

      if (bestMatch?.previewUrl) {
        const previewUrl = bestMatch.previewUrl.trim();
        const cover = bestMatch.artworkUrl100
          ? bestMatch.artworkUrl100.replace("100x100bb.jpg", "600x600bb.jpg")
          : null;
        return {
          url: previewUrl,
          contentType: previewUrl.toLowerCase().endsWith(".mp3")
            ? "audio/mpeg"
            : "audio/mp4",
          coverUrl: isRealRemoteCoverUrl(cover) ? cover : null,
        };
      }
    }
  } catch {
    // Both upstream providers failed
  }

  return null;
}

/**
 * Resolves a fresh playable preview URL for a track (Deezer first, iTunes fallback).
 */
export async function resolveFreshPreviewUrl(
  artist: string,
  title: string
): Promise<ResolvedPreview | null> {
  const result = await resolvePreviewWithMeta(artist, title);
  if (!result) return null;
  return {
    url: result.url,
    contentType: result.contentType,
  };
}

async function resolveDirectAlbumCover(
  artist: string,
  title: string
): Promise<string | null> {
  const query = `${artist} ${title}`.trim();

  try {
    const itunesUrl = `https://itunes.apple.com/search?term=${encodeURIComponent(
      query
    )}&entity=album&limit=8`;
    const res = await fetch(itunesUrl, {
      cache: "no-store",
      signal: AbortSignal.timeout(EXTERNAL_FETCH_TIMEOUT_MS),
    });
    if (res.ok) {
      const data = (await res.json()) as { results?: ItunesAlbumSearchItem[] };
      const items = Array.isArray(data.results) ? data.results : [];
      const match =
        items.find(
          (item) =>
            item.artworkUrl100 &&
            artistRoughlyMatches(item.artistName ?? "", artist) &&
            titleRoughlyMatches(item.collectionName ?? "", title)
        ) ??
        items.find(
          (item) =>
            item.artworkUrl100 &&
            artistRoughlyMatches(item.artistName ?? "", artist)
        );
      if (match?.artworkUrl100) {
        const highRes = match.artworkUrl100.replace("100x100bb.jpg", "600x600bb.jpg");
        if (isRealRemoteCoverUrl(highRes)) return highRes;
      }
    }
  } catch {
    // Fall through to Deezer album search
  }

  try {
    const deezerUrl = `https://api.deezer.com/search/album?q=${encodeURIComponent(
      query
    )}&limit=8`;
    const res = await fetch(deezerUrl, {
      cache: "no-store",
      signal: AbortSignal.timeout(EXTERNAL_FETCH_TIMEOUT_MS),
    });
    if (res.ok) {
      const data = (await res.json()) as { data?: DeezerAlbumSearchItem[] };
      const items = Array.isArray(data.data) ? data.data : [];
      const match =
        items.find(
          (item) =>
            artistRoughlyMatches(item.artist?.name ?? "", artist) &&
            titleRoughlyMatches(item.title ?? "", title)
        ) ??
        items.find((item) => artistRoughlyMatches(item.artist?.name ?? "", artist));
      const cover = match?.cover_xl ?? match?.cover_big ?? match?.cover_medium ?? null;
      if (isRealRemoteCoverUrl(cover)) return cover;
    }
  } catch {
    // Ignore fallback failure
  }

  return null;
}

async function resolveDirectTrackCover(
  artist: string,
  title: string
): Promise<string | null> {
  const query = `${artist} ${title}`.trim();
  if (!query) return null;

  try {
    const itunesUrl = `https://itunes.apple.com/search?term=${encodeURIComponent(
      query
    )}&entity=song&limit=6`;
    const res = await fetch(itunesUrl, {
      cache: "no-store",
      signal: AbortSignal.timeout(EXTERNAL_FETCH_TIMEOUT_MS),
    });
    if (res.ok) {
      const data = (await res.json()) as { results?: ItunesSongSearchItem[] };
      const items = Array.isArray(data.results)
        ? data.results.filter(
            (item) =>
              Boolean(item.artworkUrl100) &&
              !isSpamTrack(item.artistName ?? "", item.trackName ?? "")
          )
        : [];
      const match =
        items.find(
          (item) =>
            artistRoughlyMatches(item.artistName ?? "", artist) &&
            titleRoughlyMatches(item.trackName ?? "", title)
        ) ??
        items.find((item) => artistRoughlyMatches(item.artistName ?? "", artist)) ??
        items[0];
      if (match?.artworkUrl100) {
        const highRes = match.artworkUrl100.replace("100x100bb.jpg", "600x600bb.jpg");
        if (isRealRemoteCoverUrl(highRes)) return highRes;
      }
    }
  } catch {
    // Fall through to album cover lookup
  }

  return resolveDirectAlbumCover(artist, title);
}

interface ResolvedChallengeMedia {
  entry: CuratedPoolEntry;
  albumId: string | null;
  songId: string | null;
  coverUrl: string | null;
  previewQuery: string | null;
  releaseYear: number | null;
}

async function resolveNeedleCandidate(
  entry: CuratedPoolEntry
): Promise<ResolvedChallengeMedia | null> {
  const preview = await resolvePreviewWithMeta(entry.artist, entry.title);
  if (!preview) {
    return null;
  }

  let songId: string | null = null;
  let coverUrl: string | null = null;

  try {
    const foundSongs = await searchSongs(`${entry.artist} ${entry.title}`);
    const matchedSong =
      foundSongs.find(
        (song) =>
          artistRoughlyMatches(song.artistName, entry.artist) &&
          titleRoughlyMatches(song.title, entry.title)
      ) ??
      foundSongs.find((song) => artistRoughlyMatches(song.artistName, entry.artist));

    if (matchedSong) {
      songId = matchedSong.id;
      if (isRealRemoteCoverUrl(matchedSong.coverUrl)) {
        coverUrl = matchedSong.coverUrl;
      }
    }
  } catch {
    // Keep challenge creation resilient even if catalog song persistence fails
  }

  if (!coverUrl) {
    coverUrl = await resolveDirectTrackCover(entry.artist, entry.title);
  }

  if (!coverUrl && isRealRemoteCoverUrl(preview.coverUrl)) {
    coverUrl = preview.coverUrl;
  }

  return {
    entry,
    albumId: null,
    songId,
    coverUrl,
    previewQuery: `${entry.artist} ${entry.title}`,
    releaseYear: entry.releaseYear ?? null,
  };
}

async function resolveSleeveCandidate(
  entry: CuratedPoolEntry
): Promise<ResolvedChallengeMedia | null> {
  let albumId: string | null = null;
  let coverUrl: string | null = null;
  let releaseYear: number | null = entry.releaseYear ?? null;

  try {
    const foundAlbums = await searchAlbums(`${entry.artist} ${entry.title}`);
    const matchedAlbum =
      foundAlbums.find(
        (album) =>
          isRealRemoteCoverUrl(album.defaultCoverUrl) &&
          artistRoughlyMatches(album.artistName, entry.artist) &&
          titleRoughlyMatches(album.title, entry.title)
      ) ??
      foundAlbums.find(
        (album) =>
          isRealRemoteCoverUrl(album.defaultCoverUrl) &&
          titleRoughlyMatches(album.title, entry.title)
      );

    if (matchedAlbum && isRealRemoteCoverUrl(matchedAlbum.defaultCoverUrl)) {
      albumId = matchedAlbum.id;
      coverUrl = matchedAlbum.defaultCoverUrl;
      if (!releaseYear && matchedAlbum.releaseYear) {
        releaseYear = matchedAlbum.releaseYear;
      }
    }
  } catch {
    // Continue to direct lookup fallback
  }

  if (!coverUrl) {
    coverUrl = await resolveDirectAlbumCover(entry.artist, entry.title);
  }

  if (!isRealRemoteCoverUrl(coverUrl)) {
    return null;
  }

  return {
    entry,
    albumId,
    songId: null,
    coverUrl,
    previewQuery: null,
    releaseYear,
  };
}

/**
 * Loads today's (or the specified date's) daily challenge for a game type,
 * deterministically creating and persisting it on first access in a race-safe way.
 */
export async function getOrCreateDailyChallenge(
  gameType: GameType,
  dateKey: string = getTodayDateKey()
): Promise<DailyChallengeRecord> {
  const [existing] = await db
    .select()
    .from(dailyChallenges)
    .where(
      and(
        eq(dailyChallenges.challengeDate, dateKey),
        eq(dailyChallenges.gameType, gameType)
      )
    )
    .limit(1);

  if (existing) {
    return existing;
  }

  const pool = gameType === "needle" ? CURATED_NEEDLE_POOL : CURATED_SLEEVE_POOL;
  const recentWindow = Math.max(1, Math.min(45, pool.length - 1));

  const recentRows = await db
    .select({
      targetTitle: dailyChallenges.targetTitle,
      targetArtist: dailyChallenges.targetArtist,
    })
    .from(dailyChallenges)
    .where(eq(dailyChallenges.gameType, gameType))
    .orderBy(desc(dailyChallenges.challengeDate))
    .limit(recentWindow);

  const recentlyUsedKeys = new Set(
    recentRows.map(
      (row) => `${normalizeForMatch(row.targetArtist)}::${normalizeForMatch(row.targetTitle)}`
    )
  );

  const startIndex = deterministicStartIndex(`${dateKey}:${gameType}`, pool.length);

  // Build ordered candidate list, prioritizing entries not recently used
  const freshCandidates: CuratedPoolEntry[] = [];
  const fallbackCandidates: CuratedPoolEntry[] = [];

  for (let offset = 0; offset < pool.length; offset++) {
    const candidate = pool[(startIndex + offset) % pool.length];
    const key = `${normalizeForMatch(candidate.artist)}::${normalizeForMatch(candidate.title)}`;
    if (!recentlyUsedKeys.has(key)) {
      freshCandidates.push(candidate);
    } else {
      fallbackCandidates.push(candidate);
    }
  }

  const orderedCandidates = [...freshCandidates, ...fallbackCandidates];

  let resolved: ResolvedChallengeMedia | null = null;
  const attemptsLimit = Math.min(MAX_RESOLUTION_ATTEMPTS, orderedCandidates.length);

  for (let i = 0; i < attemptsLimit; i++) {
    const candidate = orderedCandidates[i];
    const result =
      gameType === "needle"
        ? await resolveNeedleCandidate(candidate)
        : await resolveSleeveCandidate(candidate);

    if (result) {
      resolved = result;
      break;
    }
  }

  if (!resolved) {
    const first = orderedCandidates[0];
    resolved = {
      entry: first,
      albumId: null,
      songId: null,
      coverUrl: null,
      previewQuery: gameType === "needle" ? `${first.artist} ${first.title}` : null,
      releaseYear: first.releaseYear ?? null,
    };
  }

  const challengeNumber = getChallengeNumber(dateKey);

  await db
    .insert(dailyChallenges)
    .values({
      challengeDate: dateKey,
      gameType,
      challengeNumber,
      targetTitle: resolved.entry.title,
      targetArtist: resolved.entry.artist,
      albumId: resolved.albumId,
      songId: resolved.songId,
      coverUrl: resolved.coverUrl,
      previewQuery: resolved.previewQuery,
      releaseYear: resolved.releaseYear,
    })
    .onConflictDoNothing({
      target: [dailyChallenges.challengeDate, dailyChallenges.gameType],
    });

  const [created] = await db
    .select()
    .from(dailyChallenges)
    .where(
      and(
        eq(dailyChallenges.challengeDate, dateKey),
        eq(dailyChallenges.gameType, gameType)
      )
    )
    .limit(1);

  if (!created) {
    throw new Error(`Failed to persist daily challenge for ${gameType} on ${dateKey}.`);
  }

  return created;
}

/**
 * Builds the client-facing daily game state for a user (or guest).
 * Anti-cheat guarantee: targetTitle, targetArtist, coverUrl, albumId, and songId
 * are strictly omitted until the user has finished (status === "won" | "lost").
 */
export async function getDailyGameStateForUser(
  gameType: GameType,
  userId: string | null,
  dateKey: string = getTodayDateKey()
): Promise<DailyGameClientState> {
  const challenge = await getOrCreateDailyChallenge(gameType, dateKey);

  let attempt: typeof gameAttempts.$inferSelect | undefined;
  let statRow: typeof userGameStats.$inferSelect | undefined;

  if (userId) {
    const [attemptRows, statRows] = await Promise.all([
      db
        .select()
        .from(gameAttempts)
        .where(
          and(
            eq(gameAttempts.userId, userId),
            eq(gameAttempts.challengeId, challenge.id)
          )
        )
        .limit(1),
      db
        .select()
        .from(userGameStats)
        .where(
          and(
            eq(userGameStats.userId, userId),
            eq(userGameStats.gameType, gameType)
          )
        )
        .limit(1),
    ]);

    attempt = attemptRows[0];
    statRow = statRows[0];
  }

  const guesses: GameGuess[] = Array.isArray(attempt?.guesses) ? attempt.guesses : [];
  const rawStatus = attempt?.status;
  const status: GameStatus =
    rawStatus === "won" || rawStatus === "lost" ? rawStatus : "in_progress";
  const triesUsed = guesses.length;
  const isFinished = status === "won" || status === "lost";

  let resolvedCoverUrl: string | null = challenge.coverUrl ?? null;

  if (gameType === "needle" && isFinished && !isRealRemoteCoverUrl(resolvedCoverUrl)) {
    try {
      const healedCover = await resolveDirectTrackCover(
        challenge.targetArtist,
        challenge.targetTitle
      );
      if (isRealRemoteCoverUrl(healedCover)) {
        resolvedCoverUrl = healedCover;
        await db
          .update(dailyChallenges)
          .set({ coverUrl: healedCover })
          .where(eq(dailyChallenges.id, challenge.id));
      }
    } catch {
      // Non-fatal: keep existing coverUrl if healing fails
    }
  }

  const solution: DailyGameSolution | null = isFinished
    ? {
        title: challenge.targetTitle,
        artist: challenge.targetArtist,
        coverUrl: resolvedCoverUrl,
        albumId: challenge.albumId ?? null,
        songId: challenge.songId ?? null,
        releaseYear: challenge.releaseYear ?? null,
      }
    : null;

  const sharedToFeed =
    userId && isFinished
      ? await hasUserSharedDailyResult(userId, gameType, challenge.challengeNumber)
      : false;

  const baseState: DailyGameClientState = {
    gameType,
    challengeDate: challenge.challengeDate,
    challengeNumber: challenge.challengeNumber,
    status,
    triesUsed,
    maxTries: MAX_TRIES,
    guesses,
    solution,
    stats: userId ? formatStatSummary(gameType, statRow) : null,
    sharedToFeed,
  };

  if (gameType === "needle") {
    return {
      ...baseState,
      unlockedSeconds: getUnlockedNeedleSeconds(triesUsed, status),
      audioUrl: `/api/v1/games/daily/audio?d=${encodeURIComponent(
        challenge.challengeDate
      )}`,
    };
  }

  return {
    ...baseState,
    coverProxyUrl: `/api/v1/games/daily/cover?d=${encodeURIComponent(
      challenge.challengeDate
    )}&v=${triesUsed}-${status}`,
  };
}

/**
 * Evaluates and persists a user's guess (or skip) for today's daily challenge,
 * atomically updating consecutive-day streaks and permanent highest medal tiers on completion.
 */
export async function submitDailyGuess(
  userId: string,
  gameType: GameType,
  input: { title?: string; artist?: string; skip?: boolean },
  dateKey: string = getTodayDateKey()
): Promise<DailyGameClientState> {
  const isSkip = Boolean(input.skip);
  const rawTitle = typeof input.title === "string" ? input.title.trim() : "";
  const rawArtist = typeof input.artist === "string" ? input.artist.trim() : "";

  if (!isSkip && rawTitle.length === 0) {
    throw new GameValidationError("A guess title is required unless skipping.");
  }

  const challenge = await getOrCreateDailyChallenge(gameType, dateKey);

  await db.transaction(async (tx) => {
    await tx
      .insert(gameAttempts)
      .values({
        userId,
        challengeId: challenge.id,
        gameType,
        challengeDate: challenge.challengeDate,
        guesses: [],
        status: "in_progress",
      })
      .onConflictDoNothing({
        target: [gameAttempts.userId, gameAttempts.challengeId],
      });

    const [attempt] = await tx
      .select()
      .from(gameAttempts)
      .where(
        and(
          eq(gameAttempts.userId, userId),
          eq(gameAttempts.challengeId, challenge.id)
        )
      )
      .limit(1);

    if (!attempt) {
      throw new Error("Failed to initialize game attempt.");
    }

    const existingGuesses: GameGuess[] = Array.isArray(attempt.guesses)
      ? attempt.guesses
      : [];

    if (attempt.status !== "in_progress" || existingGuesses.length >= MAX_TRIES) {
      throw new GameAlreadyCompletedError(
        "You have already completed today's challenge."
      );
    }

    const attemptNumber = existingGuesses.length + 1;
    let nextGuess: GameGuess;

    if (isSkip) {
      nextGuess = {
        guessText: "Skipped",
        correct: false,
        skipped: true,
        attemptNumber,
      };
    } else {
      const cleanTitle = rawTitle.slice(0, 200);
      const cleanArtist = rawArtist ? rawArtist.slice(0, 200) : undefined;
      const correct = isGuessCorrect(
        gameType,
        cleanTitle,
        cleanArtist,
        challenge.targetTitle,
        challenge.targetArtist
      );

      nextGuess = {
        guessText: cleanTitle,
        ...(cleanArtist ? { artistName: cleanArtist } : {}),
        correct,
        attemptNumber,
      };
    }

    const updatedGuesses: GameGuess[] = [...existingGuesses, nextGuess];
    const nextStatus: GameStatus = nextGuess.correct
      ? "won"
      : updatedGuesses.length >= MAX_TRIES
        ? "lost"
        : "in_progress";

    const isCompleted = nextStatus === "won" || nextStatus === "lost";
    const now = new Date();

    const [updatedAttempt] = await tx
      .update(gameAttempts)
      .set({
        guesses: updatedGuesses,
        status: nextStatus,
        completedAt: isCompleted ? now : null,
        updatedAt: now,
      })
      .where(
        and(
          eq(gameAttempts.id, attempt.id),
          eq(gameAttempts.status, "in_progress"),
          sql`jsonb_array_length(${gameAttempts.guesses}) = ${existingGuesses.length}`
        )
      )
      .returning({ id: gameAttempts.id });

    if (!updatedAttempt) {
      throw new GameAlreadyCompletedError(
        "Your attempt was already updated by another request."
      );
    }

    if (isCompleted) {
      await tx
        .insert(userGameStats)
        .values({
          userId,
          gameType,
          currentStreak: 0,
          bestStreak: 0,
          totalPlayed: 0,
          totalWon: 0,
          lastWonDate: null,
          highestTier: 0,
        })
        .onConflictDoNothing({
          target: [userGameStats.userId, userGameStats.gameType],
        });

      const [existingStats] = await tx
        .select()
        .from(userGameStats)
        .where(
          and(
            eq(userGameStats.userId, userId),
            eq(userGameStats.gameType, gameType)
          )
        )
        .limit(1);

      if (existingStats) {
        const nextTotalPlayed = existingStats.totalPlayed + 1;

        if (nextStatus === "won") {
          const previousDateKey = getPreviousDateKey(challenge.challengeDate);
          const nextStreak =
            existingStats.lastWonDate === challenge.challengeDate
              ? existingStats.currentStreak
              : existingStats.lastWonDate === previousDateKey
                ? existingStats.currentStreak + 1
                : 1;
          const nextBestStreak = Math.max(existingStats.bestStreak, nextStreak);
          const nextHighestTier = Math.max(
            existingStats.highestTier,
            computeStreakTier(nextStreak)
          );

          await tx
            .update(userGameStats)
            .set({
              currentStreak: nextStreak,
              bestStreak: nextBestStreak,
              totalPlayed: nextTotalPlayed,
              totalWon: existingStats.totalWon + 1,
              lastWonDate: challenge.challengeDate,
              highestTier: nextHighestTier,
              updatedAt: now,
            })
            .where(eq(userGameStats.id, existingStats.id));
        } else {
          // On loss: reset currentStreak to 0, while permanently preserving bestStreak and highestTier
          await tx
            .update(userGameStats)
            .set({
              currentStreak: 0,
              totalPlayed: nextTotalPlayed,
              updatedAt: now,
            })
            .where(eq(userGameStats.id, existingStats.id));
        }
      }
    }
  });

  return getDailyGameStateForUser(gameType, userId, challenge.challengeDate);
}

/**
 * Batch-fetches visible streak medal tiers for a list of users, honoring each
 * user's showNeedleBadge and showSleeveBadge visibility preferences.
 */
export async function getVisibleBadgesForUsers(
  userIds: string[]
): Promise<Record<string, UserVisibleBadges>> {
  const uniqueIds = Array.from(new Set(userIds.filter(Boolean)));
  const result: Record<string, UserVisibleBadges> = {};

  if (uniqueIds.length === 0) {
    return result;
  }

  for (const id of uniqueIds) {
    result[id] = { needleTier: 0, sleeveTier: 0 };
  }

  const [userRows, statRows] = await Promise.all([
    db
      .select({
        id: users.id,
        showNeedleBadge: users.showNeedleBadge,
        showSleeveBadge: users.showSleeveBadge,
      })
      .from(users)
      .where(inArray(users.id, uniqueIds)),
    db
      .select({
        userId: userGameStats.userId,
        gameType: userGameStats.gameType,
        highestTier: userGameStats.highestTier,
      })
      .from(userGameStats)
      .where(inArray(userGameStats.userId, uniqueIds)),
  ]);

  const prefMap = new Map<string, { showNeedleBadge: boolean; showSleeveBadge: boolean }>();
  for (const row of userRows) {
    prefMap.set(row.id, {
      showNeedleBadge: row.showNeedleBadge,
      showSleeveBadge: row.showSleeveBadge,
    });
  }

  for (const stat of statRows) {
    const prefs = prefMap.get(stat.userId);
    const entry = result[stat.userId];
    if (!prefs || !entry) continue;

    if (stat.gameType === "needle" && prefs.showNeedleBadge) {
      entry.needleTier = normalizeStreakTier(stat.highestTier);
    } else if (stat.gameType === "sleeve" && prefs.showSleeveBadge) {
      entry.sleeveTier = normalizeStreakTier(stat.highestTier);
    }
  }

  return result;
}

/**
 * Fetches complete daily game statistics for both games for a single user
 * (intended for Profile and Settings views).
 */
export async function getAllGameStatsForUser(userId: string): Promise<{
  needle: UserGameStatSummary;
  sleeve: UserGameStatSummary;
}> {
  const rows = await db
    .select()
    .from(userGameStats)
    .where(eq(userGameStats.userId, userId));

  const needleRow = rows.find((row) => row.gameType === "needle");
  const sleeveRow = rows.find((row) => row.gameType === "sleeve");

  return {
    needle: formatStatSummary("needle", needleRow),
    sleeve: formatStatSummary("sleeve", sleeveRow),
  };
}

function sanitizeShareNote(rawNote?: string): string {
  if (typeof rawNote !== "string") return "";
  return rawNote
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, 140);
}

/**
 * Builds a spoiler-free share text for a completed daily challenge.
 * Never includes target title, target artist, or album links.
 */
export function buildShareResultText(
  gameType: GameType,
  challengeNumber: number,
  status: "won" | "lost",
  guesses: GameGuess[],
  currentStreak: number,
  note?: string
): string {
  const slots: string[] = [];
  for (let i = 0; i < MAX_TRIES; i++) {
    const guess = guesses[i];
    if (!guess) {
      slots.push("⬜");
    } else if (guess.correct) {
      slots.push("🟩");
    } else if (guess.skipped) {
      slots.push("⬛");
    } else {
      slots.push("🟥");
    }
  }

  const grid = slots.join("");
  const outcome =
    status === "won"
      ? `solved in ${guesses.length}/${MAX_TRIES}`
      : `missed (X/${MAX_TRIES})`;
  const headerLine = `musi5t · ${gameType} #${challengeNumber} — ${outcome}`;
  const gridLine = `${grid}${currentStreak > 0 ? ` · streak: ${currentStreak}d` : ""}`;
  const cleanNote = sanitizeShareNote(note);

  const fullText = cleanNote
    ? `${headerLine}\n${gridLine}\n\n${cleanNote}`
    : `${headerLine}\n${gridLine}`;

  return fullText.slice(0, 500);
}

/**
 * Checks whether the user has already published a public feed post for
 * the specified daily game challenge number.
 */
export async function hasUserSharedDailyResult(
  userId: string,
  gameType: GameType,
  challengeNumber: number
): Promise<boolean> {
  const prefix = `musi5t · ${gameType} #${challengeNumber} %`;
  const [existing] = await db
    .select({ id: posts.id })
    .from(posts)
    .where(
      and(
        eq(posts.authorId, userId),
        isNull(posts.deletedAt),
        eq(posts.isPublic, true),
        like(posts.body, prefix)
      )
    )
    .limit(1);

  return Boolean(existing);
}

/**
 * Publishes a spoiler-free daily game result to the public community feed
 * without tagging any album.
 */
export async function shareDailyGameResultToFeed(
  userId: string,
  gameType: GameType,
  note?: string,
  dateKey: string = getTodayDateKey()
): Promise<{ postId: string; body: string }> {
  const challenge = await getOrCreateDailyChallenge(gameType, dateKey);

  const [attemptRows, statRows] = await Promise.all([
    db
      .select()
      .from(gameAttempts)
      .where(
        and(
          eq(gameAttempts.userId, userId),
          eq(gameAttempts.challengeId, challenge.id)
        )
      )
      .limit(1),
    db
      .select()
      .from(userGameStats)
      .where(
        and(
          eq(userGameStats.userId, userId),
          eq(userGameStats.gameType, gameType)
        )
      )
      .limit(1),
  ]);

  const attempt = attemptRows[0];
  const statRow = statRows[0];

  if (!attempt || (attempt.status !== "won" && attempt.status !== "lost")) {
    throw new GameValidationError(
      "Finish today's challenge before sharing your result to the feed."
    );
  }

  const alreadyShared = await hasUserSharedDailyResult(
    userId,
    gameType,
    challenge.challengeNumber
  );
  if (alreadyShared) {
    throw new GameAlreadySharedError(
      "You have already shared today's result to the feed."
    );
  }

  const guesses: GameGuess[] = Array.isArray(attempt.guesses) ? attempt.guesses : [];
  const statSummary = formatStatSummary(gameType, statRow);
  const cleanNote = sanitizeShareNote(note);

  const body = buildShareResultText(
    gameType,
    challenge.challengeNumber,
    attempt.status,
    guesses,
    statSummary.currentStreak,
    cleanNote
  );

  const [inserted] = await db
    .insert(posts)
    .values({
      authorId: userId,
      body,
      isPublic: true,
    })
    .returning({
      id: posts.id,
      body: posts.body,
    });

  if (!inserted) {
    throw new Error("Failed to publish daily game result to the feed.");
  }

  return {
    postId: inserted.id,
    body: inserted.body,
  };
}

/**
 * Computes the deterministic community streak leaderboard for a game type,
 * including the top N players and the current user's ranked row if applicable.
 */
export async function getGameLeaderboard(
  gameType: GameType,
  currentUserId: string | null,
  limit = 10
): Promise<GameLeaderboardData> {
  const rows = await db
    .select({
      userId: userGameStats.userId,
      username: users.username,
      displayName: users.displayName,
      avatarUrl: users.avatarUrl,
      themeKey: users.themeKey,
      currentStreak: userGameStats.currentStreak,
      bestStreak: userGameStats.bestStreak,
      totalPlayed: userGameStats.totalPlayed,
      totalWon: userGameStats.totalWon,
      lastWonDate: userGameStats.lastWonDate,
      updatedAt: userGameStats.updatedAt,
    })
    .from(userGameStats)
    .innerJoin(users, eq(userGameStats.userId, users.id))
    .where(
      and(
        eq(userGameStats.gameType, gameType),
        gt(userGameStats.totalWon, 0)
      )
    );

  const todayKey = getTodayDateKey();
  const previousKey = getPreviousDateKey(todayKey);

  const scored = rows.map((row) => {
    const effectiveCurrentStreak =
      row.lastWonDate === todayKey || row.lastWonDate === previousKey
        ? row.currentStreak
        : 0;
    const winRate =
      row.totalPlayed > 0 ? Math.round((row.totalWon / row.totalPlayed) * 100) : 0;

    return {
      ...row,
      effectiveCurrentStreak,
      winRate,
    };
  });

  scored.sort((a, b) => {
    if (b.effectiveCurrentStreak !== a.effectiveCurrentStreak) {
      return b.effectiveCurrentStreak - a.effectiveCurrentStreak;
    }
    if (b.bestStreak !== a.bestStreak) {
      return b.bestStreak - a.bestStreak;
    }
    if (b.totalWon !== a.totalWon) {
      return b.totalWon - a.totalWon;
    }
    if (b.winRate !== a.winRate) {
      return b.winRate - a.winRate;
    }
    return a.updatedAt.getTime() - b.updatedAt.getTime();
  });

  const ranked = scored.map((row, index) => ({
    ...row,
    rank: index + 1,
  }));

  const safeLimit = Math.max(1, limit);
  const topSlice = ranked.slice(0, safeLimit);
  const currentUserRanked = currentUserId
    ? ranked.find((row) => row.userId === currentUserId) ?? null
    : null;

  const badgeUserIds = topSlice.map((row) => row.userId);
  if (currentUserRanked) {
    badgeUserIds.push(currentUserRanked.userId);
  }

  const badgeMap = await getVisibleBadgesForUsers(badgeUserIds);

  const toEntry = (
    row: (typeof ranked)[number]
  ): GameLeaderboardEntry => ({
    rank: row.rank,
    userId: row.userId,
    username: row.username,
    displayName: row.displayName,
    avatarUrl: row.avatarUrl,
    themeKey: row.themeKey,
    currentStreak: row.effectiveCurrentStreak,
    bestStreak: row.bestStreak,
    totalWon: row.totalWon,
    winRate: row.winRate,
    badges: badgeMap[row.userId] ?? { needleTier: 0, sleeveTier: 0 },
    isCurrentUser: currentUserId === row.userId,
  });

  return {
    gameType,
    entries: topSlice.map(toEntry),
    currentUserEntry: currentUserRanked ? toEntry(currentUserRanked) : null,
  };
}
