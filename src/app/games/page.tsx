import type { Metadata } from "next";
import { getCurrentUser } from "@/lib/auth/session";
import { getDailyGameStateForUser } from "@/lib/games/daily-service";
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

  const [needleState, sleeveState] = await Promise.all([
    getDailyGameStateForUser("needle", currentUser?.id ?? null, dateKey),
    getDailyGameStateForUser("sleeve", currentUser?.id ?? null, dateKey),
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
      dateKey={dateKey}
      challengeNumber={challengeNumber}
      initialSecondsUntilReset={secondsUntilReset}
    />
  );
}
