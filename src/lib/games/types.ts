export type GameType = "needle" | "sleeve";

export type StreakTier = 0 | 7 | 15 | 30 | 90;

export type GameStatus = "in_progress" | "won" | "lost";

export interface GameGuess {
  guessText: string;
  artistName?: string;
  correct: boolean;
  skipped?: boolean;
  attemptNumber: number;
}

export interface UserVisibleBadges {
  needleTier: StreakTier;
  sleeveTier: StreakTier;
}

export interface UserGameStatSummary {
  gameType: GameType;
  currentStreak: number;
  bestStreak: number;
  totalPlayed: number;
  totalWon: number;
  winRate: number;
  lastWonDate: string | null;
  highestTier: StreakTier;
}

export interface DailyGameSolution {
  title: string;
  artist: string;
  coverUrl: string | null;
  albumId: string | null;
  songId: string | null;
  releaseYear: number | null;
}

export interface DailyGameClientState {
  gameType: GameType;
  challengeDate: string;
  challengeNumber: number;
  status: GameStatus;
  triesUsed: number;
  maxTries: number;
  guesses: GameGuess[];
  unlockedSeconds?: number;
  audioUrl?: string;
  coverProxyUrl?: string;
  solution: DailyGameSolution | null;
  stats: UserGameStatSummary | null;
  sharedToFeed: boolean;
}

export interface GameLeaderboardEntry {
  rank: number;
  userId: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  themeKey: string;
  currentStreak: number;
  bestStreak: number;
  totalWon: number;
  winRate: number;
  badges: UserVisibleBadges;
  isCurrentUser: boolean;
}

export interface GameLeaderboardData {
  gameType: GameType;
  entries: GameLeaderboardEntry[];
  currentUserEntry: GameLeaderboardEntry | null;
}

export const MAX_TRIES = 3;

export const NEEDLE_WINDOWS_SECONDS = [3, 10, 20] as const;

export const STREAK_TIERS = [7, 15, 30, 90] as const;

export const GAME_TIMEZONE = "America/Argentina/Buenos_Aires";

export const LAUNCH_EPOCH_DATE = "2026-12-20";

const MS_PER_DAY = 86_400_000;

export function computeStreakTier(streak: number): StreakTier {
  if (streak >= 90) return 90;
  if (streak >= 30) return 30;
  if (streak >= 15) return 15;
  if (streak >= 7) return 7;
  return 0;
}

export function normalizeStreakTier(value: number | null | undefined): StreakTier {
  if (value === 90) return 90;
  if (value === 30) return 30;
  if (value === 15) return 15;
  if (value === 7) return 7;
  return 0;
}

export function getTodayDateKey(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: GAME_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

function parseDateKeyUtcMs(dateKey: string): number {
  const [yearStr, monthStr, dayStr] = dateKey.split("-");
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  return Date.UTC(year, month - 1, day);
}

export function getPreviousDateKey(dateKey: string): string {
  const prevMs = parseDateKeyUtcMs(dateKey) - MS_PER_DAY;
  const d = new Date(prevMs);
  const year = d.getUTCFullYear();
  const month = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function getSecondsUntilNextReset(now: Date = new Date()): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: GAME_TIMEZONE,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(now);

  const hourRaw = Number(parts.find((p) => p.type === "hour")?.value ?? "0");
  const hour = hourRaw === 24 ? 0 : hourRaw;
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? "0");
  const second = Number(parts.find((p) => p.type === "second")?.value ?? "0");

  const elapsedSeconds = hour * 3600 + minute * 60 + second;
  const remaining = 86_400 - elapsedSeconds;
  return remaining > 0 ? remaining : 86_400;
}

export function getChallengeNumber(dateKey: string): number {
  const targetMs = parseDateKeyUtcMs(dateKey);
  const epochMs = parseDateKeyUtcMs(LAUNCH_EPOCH_DATE);
  const diffDays = Math.floor((targetMs - epochMs) / MS_PER_DAY) + 1;
  return Math.max(1, diffDays);
}

export function getUnlockedNeedleSeconds(
  triesUsed: number,
  status: GameStatus
): number {
  if (status === "won" || status === "lost") {
    return 30;
  }
  const idx = Math.max(
    0,
    Math.min(triesUsed, NEEDLE_WINDOWS_SECONDS.length - 1)
  );
  return NEEDLE_WINDOWS_SECONDS[idx];
}

export function isGameType(value: unknown): value is GameType {
  return value === "needle" || value === "sleeve";
}
