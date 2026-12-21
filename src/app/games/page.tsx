import type { Metadata } from "next";
import { getCurrentUser } from "@/lib/auth/session";
import {
  getDailyGameStateForUser,
  getGameLeaderboard,
} from "@/lib/games/daily-service";
import {
  getChallengeNumber,
  getSecondsUntilNextReset,
  getTodayDateKey,
} from "@/lib/games/types";
import { GamesView } from "@/components/games/GamesView";

export const instant = false;

export const metadata: Metadata = {
  title: "Daily Games — musi5t",
  description:
    "Play needle and sleeve daily music challenges on musi5t and unlock streak medals.",
};

export default async function GamesPage() {
  const currentUser = await getCurrentUser();
  const dateKey = getTodayDateKey();
  const challengeNumber = getChallengeNumber(dateKey);
  const secondsUntilReset = getSecondsUntilNextReset();
  const currentUserId = currentUser?.id ?? null;

  const [needleState, sleeveState, needleLeaderboard, sleeveLeaderboard] =
    await Promise.all([
      getDailyGameStateForUser("needle", currentUserId, dateKey),
      getDailyGameStateForUser("sleeve", currentUserId, dateKey),
      getGameLeaderboard("needle", currentUserId),
      getGameLeaderboard("sleeve", currentUserId),
    ]);

  const currentUserSummary = currentUser
    ? {
        id: currentUser.id,
        username: currentUser.username,
        displayName: currentUser.displayName,
        avatarUrl: currentUser.avatarUrl,
        themeKey: currentUser.themeKey,
      }
    : null;

  return (
    <GamesView
      currentUser={currentUserSummary}
      initialNeedle={needleState}
      initialSleeve={sleeveState}
      initialLeaderboards={{
        needle: needleLeaderboard,
        sleeve: sleeveLeaderboard,
      }}
      dateKey={dateKey}
      challengeNumber={challengeNumber}
      initialSecondsUntilReset={secondsUntilReset}
    />
  );
}
