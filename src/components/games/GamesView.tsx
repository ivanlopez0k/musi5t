"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import Lenis from "lenis";
import { gsap, ScrollTrigger } from "@/lib/gsap";
import { setLenis, getLenis } from "@/lib/lenis-store";
import { setupNavColorTriggers } from "@/lib/nav-theme";
import { useAudioPlayer } from "@/lib/audio/AudioPlayerContext";
import type { CurrentUserSummary } from "@/components/feed/FeedView";
import { UserAvatar } from "@/components/ui/UserAvatar";
import { LogoutButton } from "@/components/ui/LogoutButton";
import { MobileMenuButton, MobileNavDrawer } from "@/components/ui/MobileNavDrawer";
import { NotificationsPopover } from "@/components/notifications/NotificationsPopover";
import {
  NEEDLE_TIER_META,
  SLEEVE_TIER_META,
  NeedleBadgeIcon,
  SleeveBadgeIcon,
  StreakBadges,
  type UnlockedStreakTier,
} from "@/components/games/StreakBadges";
import {
  MAX_TRIES,
  NEEDLE_WINDOWS_SECONDS,
  STREAK_TIERS,
  type DailyGameClientState,
  type GameLeaderboardData,
  type GameLeaderboardEntry,
  type GameType,
} from "@/lib/games/types";

interface SongSuggestion {
  id: string;
  title: string;
  artistName: string;
  coverUrl: string | null;
}

interface AlbumSuggestion {
  id: string;
  title: string;
  artistName: string;
  releaseYear: number | null;
  defaultCoverUrl: string;
}

interface GamesViewProps {
  currentUser: CurrentUserSummary | null;
  initialNeedle: DailyGameClientState;
  initialSleeve: DailyGameClientState;
  initialLeaderboards: {
    needle: GameLeaderboardData;
    sleeve: GameLeaderboardData;
  };
  dateKey: string;
  challengeNumber: number;
  initialSecondsUntilReset: number;
}

const TOTAL_CLIP_SECONDS = 30;

function formatCountdown(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  return [hours, minutes, seconds].map((n) => String(n).padStart(2, "0")).join(":");
}

function formatSecondsDisplay(seconds: number): string {
  const clamped = Math.max(0, seconds);
  const whole = Math.floor(clamped);
  const tenths = Math.floor((clamped - whole) * 10);
  return `0:${String(whole).padStart(2, "0")}.${tenths}`;
}

function getBlurStageLabel(state: DailyGameClientState): string {
  if (state.status !== "in_progress") return "revealed";
  if (state.triesUsed === 0) return "blur 3/3";
  if (state.triesUsed === 1) return "blur 2/3";
  return "blur 1/3";
}

function buildShareSummary(state: DailyGameClientState): string {
  const boxes: string[] = [];
  for (let i = 0; i < MAX_TRIES; i++) {
    const guess = state.guesses[i];
    if (!guess) {
      boxes.push("⬜");
    } else if (guess.correct) {
      boxes.push("🟩");
    } else if (guess.skipped) {
      boxes.push("⬛");
    } else {
      boxes.push("🟥");
    }
  }
  const streakPart =
    state.stats && state.stats.currentStreak > 0
      ? ` (streak: ${state.stats.currentStreak}d)`
      : state.stats
        ? " (streak: 0d)"
        : "";
  return `musi5t · ${state.gameType} #${state.challengeNumber} ${boxes.join("")}${streakPart}`;
}

export function GamesView({
  currentUser,
  initialNeedle,
  initialSleeve,
  initialLeaderboards,
  dateKey: initialDateKey,
  challengeNumber: initialChallengeNumber,
  initialSecondsUntilReset,
}: GamesViewProps) {
  const { stop: stopGlobalAudio } = useAudioPlayer();

  const [activeTab, setActiveTab] = useState<GameType>("needle");
  const [dateKey, setDateKey] = useState(initialDateKey);
  const [challengeNumber, setChallengeNumber] = useState(initialChallengeNumber);
  const [secondsLeft, setSecondsLeft] = useState(initialSecondsUntilReset);

  const [needleState, setNeedleState] = useState<DailyGameClientState>(initialNeedle);
  const [sleeveState, setSleeveState] = useState<DailyGameClientState>(initialSleeve);
  const [leaderboards, setLeaderboards] = useState<{
    needle: GameLeaderboardData;
    sleeve: GameLeaderboardData;
  }>(initialLeaderboards);

  // Mobile nav drawer
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);

  // Needle audio state
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const rafAudioRef = useRef<number | null>(null);
  const [isAudioPlaying, setIsAudioPlaying] = useState(false);
  const [isAudioLoading, setIsAudioLoading] = useState(false);
  const [audioCurrentTime, setAudioCurrentTime] = useState(0);
  const [audioError, setAudioError] = useState<string | null>(null);

  // Needle guess & autocomplete state
  const [needleInput, setNeedleInput] = useState("");
  const [selectedSong, setSelectedSong] = useState<{ title: string; artist: string } | null>(null);
  const [songSuggestions, setSongSuggestions] = useState<SongSuggestion[]>([]);
  const [songDropdownOpen, setSongDropdownOpen] = useState(false);
  const [loadingSongs, setLoadingSongs] = useState(false);
  const [submittingNeedle, setSubmittingNeedle] = useState(false);
  const [needleError, setNeedleError] = useState<string | null>(null);

  // Sleeve guess & autocomplete state
  const [sleeveInput, setSleeveInput] = useState("");
  const [selectedAlbum, setSelectedAlbum] = useState<{ title: string; artist: string } | null>(null);
  const [albumSuggestions, setAlbumSuggestions] = useState<AlbumSuggestion[]>([]);
  const [albumDropdownOpen, setAlbumDropdownOpen] = useState(false);
  const [loadingAlbums, setLoadingAlbums] = useState(false);
  const [submittingSleeve, setSubmittingSleeve] = useState(false);
  const [sleeveError, setSleeveError] = useState<string | null>(null);
  const [coverLoading, setCoverLoading] = useState(false);

  // Share copy & feed publish state
  const [copiedGame, setCopiedGame] = useState<GameType | null>(null);
  const [shareNotes, setShareNotes] = useState<Record<GameType, string>>({
    needle: "",
    sleeve: "",
  });
  const [sharingGame, setSharingGame] = useState<GameType | null>(null);
  const [shareErrors, setShareErrors] = useState<Record<GameType, string | null>>({
    needle: null,
    sleeve: null,
  });

  // Lenis refs
  const mainRef = useRef<HTMLElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  // Dropdown container refs for outside click dismissal
  const needleSearchBoxRef = useRef<HTMLDivElement>(null);
  const sleeveSearchBoxRef = useRef<HTMLDivElement>(null);

  const unlockedSeconds =
    needleState.unlockedSeconds ??
    (needleState.status !== "in_progress" ? TOTAL_CLIP_SECONDS : NEEDLE_WINDOWS_SECONDS[0]);

  // Lenis smooth scroll initialization
  useEffect(() => {
    const mainEl = mainRef.current;
    const contentEl = contentRef.current;
    if (!mainEl || !contentEl) return;

    const lenis = new Lenis({
      wrapper: mainEl,
      content: contentEl,
      lerp: 0.18,
      wheelMultiplier: 1.05,
      smoothWheel: true,
    });
    setLenis(lenis);

    lenis.on("scroll", ScrollTrigger.update);
    const cleanupNav = setupNavColorTriggers(mainEl);

    const rafHandler = (time: number) => {
      lenis.raf(time * 1000);
    };
    gsap.ticker.add(rafHandler);
    gsap.ticker.lagSmoothing(0);

    return () => {
      cleanupNav();
      gsap.ticker.remove(rafHandler);
      lenis.destroy();
      setLenis(null);
    };
  }, []);

  useEffect(() => {
    const lenis = getLenis();
    if (!lenis) return;
    if (isMobileMenuOpen) {
      lenis.stop();
    } else {
      lenis.start();
    }
  }, [isMobileMenuOpen]);

  const scrollTo = (hash: string) => {
    const lenis = getLenis();
    if (lenis) {
      lenis.scrollTo(hash, { duration: 1.2 });
    } else {
      document.querySelector(hash)?.scrollIntoView({ behavior: "smooth" });
    }
  };

  // Stop needle audio helper
  const stopNeedleAudio = useCallback(() => {
    if (rafAudioRef.current !== null) {
      cancelAnimationFrame(rafAudioRef.current);
      rafAudioRef.current = null;
    }
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      audio.currentTime = 0;
    }
    setIsAudioPlaying(false);
    setIsAudioLoading(false);
    setAudioCurrentTime(0);
  }, []);

  // Refresh leaderboards
  const refreshLeaderboards = useCallback(async () => {
    try {
      const res = await fetch("/api/v1/games/leaderboard", { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      if (data.needle && data.sleeve) {
        setLeaderboards({
          needle: data.needle as GameLeaderboardData,
          sleeve: data.sleeve as GameLeaderboardData,
        });
      }
    } catch {
      // Keep previous leaderboard snapshot on transient failure
    }
  }, []);

  // Countdown timer to next daily reset
  const refreshDailyChallenges = useCallback(async () => {
    try {
      const res = await fetch("/api/v1/games/daily", { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      if (data.dateKey) setDateKey(data.dateKey);
      if (typeof data.challengeNumber === "number") setChallengeNumber(data.challengeNumber);
      if (typeof data.secondsUntilReset === "number") setSecondsLeft(data.secondsUntilReset);
      if (data.needle) setNeedleState(data.needle);
      if (data.sleeve) setSleeveState(data.sleeve);
      stopNeedleAudio();
      void refreshLeaderboards();
    } catch {
      // Silent retry on next user reload
    }
  }, [stopNeedleAudio, refreshLeaderboards]);

  useEffect(() => {
    const timer = setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          void refreshDailyChallenges();
          return 86400;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [refreshDailyChallenges]);

  const handleSelectTab = useCallback(
    (tab: GameType) => {
      if (tab !== "needle") {
        stopNeedleAudio();
      }
      setActiveTab(tab);
    },
    [stopNeedleAudio]
  );

  useEffect(() => {
    const audio = audioRef.current;
    return () => {
      if (rafAudioRef.current !== null) {
        cancelAnimationFrame(rafAudioRef.current);
      }
      if (audio) {
        audio.pause();
      }
    };
  }, []);

  // Smooth playhead tracker and strict window cutoff
  useEffect(() => {
    if (!isAudioPlaying) {
      if (rafAudioRef.current !== null) {
        cancelAnimationFrame(rafAudioRef.current);
        rafAudioRef.current = null;
      }
      return;
    }

    const tick = () => {
      const audio = audioRef.current;
      if (!audio || audio.paused) {
        setIsAudioPlaying(false);
        return;
      }
      if (audio.currentTime >= unlockedSeconds) {
        audio.pause();
        audio.currentTime = 0;
        setAudioCurrentTime(0);
        setIsAudioPlaying(false);
        return;
      }
      setAudioCurrentTime(audio.currentTime);
      rafAudioRef.current = requestAnimationFrame(tick);
    };

    rafAudioRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafAudioRef.current !== null) {
        cancelAnimationFrame(rafAudioRef.current);
        rafAudioRef.current = null;
      }
    };
  }, [isAudioPlaying, unlockedSeconds]);

  const handleToggleNeedlePlay = async () => {
    const audio = audioRef.current;
    if (!audio) return;

    if (isAudioPlaying) {
      stopNeedleAudio();
      return;
    }

    // Pause global floating audio player so streams never overlap
    stopGlobalAudio();
    setAudioError(null);
    setIsAudioLoading(true);

    try {
      if (audio.currentTime >= unlockedSeconds - 0.05) {
        audio.currentTime = 0;
        setAudioCurrentTime(0);
      }
      await audio.play();
      setIsAudioPlaying(true);
      setIsAudioLoading(false);
    } catch {
      setIsAudioPlaying(false);
      setIsAudioLoading(false);
      setAudioError("Could not play today's audio clip. Try again.");
    }
  };

  const handleTimelineSeek = async (e: React.MouseEvent<HTMLDivElement>) => {
    const audio = audioRef.current;
    if (!audio) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;

    const clickRatio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const clickedSeconds = clickRatio * TOTAL_CLIP_SECONDS;
    const clampedSeconds = Math.min(clickedSeconds, Math.max(0, unlockedSeconds - 0.1));

    stopGlobalAudio();
    setAudioError(null);
    audio.currentTime = clampedSeconds;
    setAudioCurrentTime(clampedSeconds);

    if (!isAudioPlaying) {
      setIsAudioLoading(true);
      try {
        await audio.play();
        setIsAudioPlaying(true);
      } catch {
        setIsAudioPlaying(false);
        setAudioError("Could not play today's audio clip. Try again.");
      } finally {
        setIsAudioLoading(false);
      }
    }
  };

  // Close autocomplete dropdowns on outside click
  useEffect(() => {
    const handleMouseDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (needleSearchBoxRef.current && !needleSearchBoxRef.current.contains(target)) {
        setSongDropdownOpen(false);
      }
      if (sleeveSearchBoxRef.current && !sleeveSearchBoxRef.current.contains(target)) {
        setAlbumDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleMouseDown);
    return () => document.removeEventListener("mousedown", handleMouseDown);
  }, []);

  // Debounced song catalog search (needle)
  useEffect(() => {
    if (!currentUser || needleState.status !== "in_progress") return;
    const query = needleInput.trim();
    if (query.length < 2 || selectedSong) {
      return;
    }

    const controller = new AbortController();
    const timeout = setTimeout(async () => {
      setLoadingSongs(true);
      try {
        const res = await fetch(`/api/v1/catalog/songs?q=${encodeURIComponent(query)}`, {
          signal: controller.signal,
        });
        if (res.ok) {
          const data = await res.json();
          const songs: SongSuggestion[] = Array.isArray(data.songs) ? data.songs.slice(0, 8) : [];
          setSongSuggestions(songs);
          setSongDropdownOpen(true);
        }
      } catch (err: unknown) {
        if (err instanceof DOMException && err.name === "AbortError") return;
      } finally {
        setLoadingSongs(false);
      }
    }, 300);

    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  }, [needleInput, selectedSong, currentUser, needleState.status]);

  // Debounced album catalog search (sleeve)
  useEffect(() => {
    if (!currentUser || sleeveState.status !== "in_progress") return;
    const query = sleeveInput.trim();
    if (query.length < 2 || selectedAlbum) {
      return;
    }

    const controller = new AbortController();
    const timeout = setTimeout(async () => {
      setLoadingAlbums(true);
      try {
        const res = await fetch(`/api/v1/catalog/albums?q=${encodeURIComponent(query)}`, {
          signal: controller.signal,
        });
        if (res.ok) {
          const data = await res.json();
          const albums: AlbumSuggestion[] = Array.isArray(data.albums)
            ? data.albums.slice(0, 8)
            : [];
          setAlbumSuggestions(albums);
          setAlbumDropdownOpen(true);
        }
      } catch (err: unknown) {
        if (err instanceof DOMException && err.name === "AbortError") return;
      } finally {
        setLoadingAlbums(false);
      }
    }, 300);

    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  }, [sleeveInput, selectedAlbum, currentUser, sleeveState.status]);

  const submitGuess = async (
    gameType: GameType,
    options: { skip?: boolean } = {}
  ) => {
    const isSkip = Boolean(options.skip);
    if (gameType === "needle") {
      if (submittingNeedle || needleState.status !== "in_progress") return;
      const titleToSend = selectedSong ? selectedSong.title : needleInput.trim();
      const artistToSend = selectedSong ? selectedSong.artist : undefined;
      if (!isSkip && !titleToSend) return;

      setSubmittingNeedle(true);
      setNeedleError(null);
      setSongDropdownOpen(false);
      try {
        const res = await fetch("/api/v1/games/daily/guess", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            isSkip
              ? { gameType: "needle", skip: true }
              : { gameType: "needle", title: titleToSend, artist: artistToSend }
          ),
        });
        const data = await res.json();
        if (!res.ok) {
          setNeedleError(data.error || "Could not submit your guess.");
          return;
        }
        const updated = data as DailyGameClientState;
        setNeedleState(updated);
        setNeedleInput("");
        setSelectedSong(null);
        setSongSuggestions([]);
        stopNeedleAudio();
        if (updated.status === "won" || updated.status === "lost") {
          void refreshLeaderboards();
        }
      } catch {
        setNeedleError("Network error while submitting your guess.");
      } finally {
        setSubmittingNeedle(false);
      }
      return;
    }

    if (submittingSleeve || sleeveState.status !== "in_progress") return;
    const titleToSend = selectedAlbum ? selectedAlbum.title : sleeveInput.trim();
    const artistToSend = selectedAlbum ? selectedAlbum.artist : undefined;
    if (!isSkip && !titleToSend) return;

    setSubmittingSleeve(true);
    setSleeveError(null);
    setAlbumDropdownOpen(false);
    try {
      const res = await fetch("/api/v1/games/daily/guess", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          isSkip
            ? { gameType: "sleeve", skip: true }
            : { gameType: "sleeve", title: titleToSend, artist: artistToSend }
        ),
      });
      const data = await res.json();
      if (!res.ok) {
        setSleeveError(data.error || "Could not submit your guess.");
        return;
      }
      const updated = data as DailyGameClientState;
      setCoverLoading(true);
      setSleeveState(updated);
      setSleeveInput("");
      setSelectedAlbum(null);
      setAlbumSuggestions([]);
      if (updated.status === "won" || updated.status === "lost") {
        void refreshLeaderboards();
      }
    } catch {
      setSleeveError("Network error while submitting your guess.");
    } finally {
      setSubmittingSleeve(false);
    }
  };

  const handleCopyResult = async (state: DailyGameClientState) => {
    const text = buildShareSummary(state);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedGame(state.gameType);
      setTimeout(() => setCopiedGame(null), 2200);
    } catch {
      // Clipboard blocked in unsupported context
    }
  };

  const handleShareToFeed = async (gameType: GameType) => {
    if (!currentUser || sharingGame) return;

    setSharingGame(gameType);
    setShareErrors((prev) => ({ ...prev, [gameType]: null }));

    try {
      const note = shareNotes[gameType].trim();
      const res = await fetch("/api/v1/games/daily/share", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          gameType,
          ...(note ? { note } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));

      if (res.ok || (res.status === 409 && data.alreadyShared)) {
        if (gameType === "needle") {
          setNeedleState((prev) => ({ ...prev, sharedToFeed: true }));
        } else {
          setSleeveState((prev) => ({ ...prev, sharedToFeed: true }));
        }
        setShareNotes((prev) => ({ ...prev, [gameType]: "" }));
        return;
      }

      setShareErrors((prev) => ({
        ...prev,
        [gameType]:
          typeof data.error === "string"
            ? data.error
            : "Could not post your result to the feed.",
      }));
    } catch {
      setShareErrors((prev) => ({
        ...prev,
        [gameType]: "Network error while posting your result.",
      }));
    } finally {
      setSharingGame(null);
    }
  };

  const renderTabStatusDot = (state: DailyGameClientState) => {
    if (state.status === "won") {
      return (
        <span
          className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-[#10B981] text-[#11110F] text-[10px] font-bold leading-none shrink-0"
          title="Solved today"
          aria-label="Solved today"
        >
          ✓
        </span>
      );
    }
    if (state.status === "lost") {
      return (
        <span
          className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-[#E11D48] text-white text-[10px] font-bold leading-none shrink-0"
          title="Missed today"
          aria-label="Missed today"
        >
          ✕
        </span>
      );
    }
    return (
      <span
        className="w-2 h-2 rounded-full bg-yellow border border-secondary/30 shrink-0"
        title="Ready to play"
        aria-label="Ready to play"
      />
    );
  };

  const renderAttemptRows = (state: DailyGameClientState) => {
    return (
      <div className="space-y-2">
        {[0, 1, 2].map((index) => {
          const guess = state.guesses[index];
          const isCurrent = state.status === "in_progress" && index === state.triesUsed;
          const tryHint =
            state.gameType === "needle"
              ? `${NEEDLE_WINDOWS_SECONDS[index]}s clip`
              : index === 0
                ? "blur 3/3"
                : index === 1
                  ? "blur 2/3"
                  : "blur 1/3";

          if (guess) {
            const rowClasses = guess.correct
              ? "border-[#10B981]/50 bg-[#10B981]/10 text-secondary"
              : guess.skipped
                ? "border-secondary/15 bg-secondary/[0.03] text-secondary/55"
                : "border-[#E11D48]/35 bg-[#E11D48]/[0.06] text-secondary";

            return (
              <div
                key={index}
                className={`flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-[0.35vw] border transition-colors ${rowClasses}`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="text-[11px] font-mono tracking-normal opacity-60 shrink-0">
                    0{index + 1}
                  </span>
                  <div className="min-w-0 flex flex-wrap items-baseline gap-x-1.5">
                    <span className="extraSmallText font-medium truncate">
                      {guess.skipped ? "Skipped" : guess.guessText}
                    </span>
                    {!guess.skipped && guess.artistName && (
                      <span className="detailText text-secondary/55 truncate">
                        · {guess.artistName}
                      </span>
                    )}
                  </div>
                </div>
                <span className="text-xs font-semibold tracking-normal shrink-0">
                  {guess.correct ? (
                    <span className="text-[#059669]">✓</span>
                  ) : guess.skipped ? (
                    <span className="text-secondary/40">→</span>
                  ) : (
                    <span className="text-[#E11D48]">✕</span>
                  )}
                </span>
              </div>
            );
          }

          return (
            <div
              key={index}
              className={`flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-[0.35vw] border transition-colors ${
                isCurrent
                  ? "border-secondary/35 bg-secondary/[0.03] text-secondary"
                  : "border-dashed border-secondary/15 bg-transparent text-secondary/35"
              }`}
            >
              <div className="flex items-center gap-2.5">
                <span className="text-[11px] font-mono tracking-normal opacity-70">
                  0{index + 1}
                </span>
                <span className="extraSmallText">
                  {isCurrent ? `Try ${index + 1} of ${MAX_TRIES}` : `Attempt ${index + 1}`}
                </span>
              </div>
              <span className="detailText tracking-normal opacity-70">{tryHint}</span>
            </div>
          );
        })}
      </div>
    );
  };

  const renderCompletionCard = (state: DailyGameClientState) => {
    if (state.status === "in_progress" || !state.solution) return null;

    const tierMetaMap = state.gameType === "needle" ? NEEDLE_TIER_META : SLEEVE_TIER_META;
    const stats = state.stats;
    const highestTier = stats?.highestTier ?? 0;
    const currentStreak = stats?.currentStreak ?? 0;
    const nextTier = STREAK_TIERS.find((t) => t > currentStreak) ?? null;
    const daysRemaining = nextTier ? Math.max(0, nextTier - currentStreak) : 0;

    const solutionHref = state.solution.albumId
      ? `/album/${state.solution.albumId}`
      : `/artist/${encodeURIComponent(state.solution.artist)}`;

    const otherGame: GameType = state.gameType === "needle" ? "sleeve" : "needle";
    const otherState = otherGame === "needle" ? needleState : sleeveState;

    return (
      <div className="mt-6 pt-6 border-t border-secondary/15 space-y-5">
        {/* Outcome Banner + Copy / Feed Share Status */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span
              className={`px-2.5 py-1 rounded-[0.25vw] text-xs font-semibold tracking-normal ${
                state.status === "won"
                  ? "bg-[#10B981] text-[#11110F]"
                  : "bg-[#E11D48] text-white"
              }`}
            >
              {state.status === "won"
                ? `Solved in ${state.triesUsed}/${MAX_TRIES}`
                : "Missed today"}
            </span>
            <span className="extraSmallText text-secondary/60">
              {state.gameType} #{state.challengeNumber}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {currentUser && state.sharedToFeed && (
              <>
                <span className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[0.3vw] bg-[#10B981]/15 border border-[#10B981]/35 text-[#059669] extraSmallText font-medium tracking-normal">
                  Posted to feed ✓
                </span>
                <Link
                  href="/feed"
                  className="inline-flex items-center px-2.5 py-1.5 rounded-[0.3vw] border border-secondary/20 hover:border-secondary bg-primary hover:bg-secondary/[0.04] extraSmallText text-secondary transition-colors"
                >
                  View feed →
                </Link>
              </>
            )}

            <button
              type="button"
              onClick={() => handleCopyResult(state)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[0.3vw] border border-secondary/20 hover:border-secondary bg-primary hover:bg-secondary/[0.04] extraSmallText text-secondary transition-colors cursor-pointer"
            >
              <span>{copiedGame === state.gameType ? "Copied!" : "Copy result"}</span>
            </button>
          </div>
        </div>

        {/* 1-Click Spoiler-Free Share to Feed (authenticated, not yet shared) */}
        {currentUser && !state.sharedToFeed && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleShareToFeed(state.gameType);
            }}
            className="p-3.5 rounded-[0.4vw] border border-secondary/15 bg-secondary/[0.025] space-y-2"
          >
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <input
                type="text"
                value={shareNotes[state.gameType]}
                onChange={(e) => {
                  const val = e.target.value;
                  setShareNotes((prev) => ({ ...prev, [state.gameType]: val }));
                  if (shareErrors[state.gameType]) {
                    setShareErrors((prev) => ({ ...prev, [state.gameType]: null }));
                  }
                }}
                maxLength={140}
                placeholder="Add a spoiler-free note (optional)"
                aria-label="Optional spoiler-free note for your feed post"
                className="min-w-0 flex-1 bg-primary border border-secondary/20 rounded-[0.3vw] px-3 py-2 extraSmallText text-secondary placeholder:text-secondary/40 focus:outline-none focus:border-secondary transition-colors"
              />
              <button
                type="submit"
                disabled={sharingGame !== null}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-[0.3vw] bg-secondary text-primary hover:bg-secondary/85 disabled:opacity-50 extraSmallText font-medium tracking-normal transition-colors cursor-pointer shrink-0 drop-shadow"
              >
                {sharingGame === state.gameType ? "Posting..." : "Post to feed"}
              </button>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="detailText text-secondary/50">
                Posts your emoji grid &amp; streak to the community feed with zero spoilers.
              </span>
              {shareNotes[state.gameType].length > 0 && (
                <span className="detailText font-mono text-secondary/45 tracking-normal">
                  {shareNotes[state.gameType].length}/140
                </span>
              )}
            </div>
            {shareErrors[state.gameType] && (
              <p className="detailText text-[#E11D48]">{shareErrors[state.gameType]}</p>
            )}
          </form>
        )}

        {/* Solution Reveal Card */}
        <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4 p-4 rounded-[0.45vw] border border-secondary/15 bg-secondary/[0.025]">
          <Link
            href={solutionHref}
            className="w-24 h-24 sm:w-28 sm:h-28 rounded-[0.35vw] overflow-clip bg-secondary/10 border border-secondary/15 drop-shadow-soft shrink-0 block group"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={state.solution.coverUrl || "/images/musi5t/vinyl_player.webp"}
              alt={`${state.solution.title} by ${state.solution.artist}`}
              draggable={false}
              className="w-full h-full object-cover pointer-events-none select-none transition-transform duration-500 group-hover:scale-105"
            />
          </Link>

          <div className="min-w-0 flex-1 space-y-1.5">
            <span className="detailText text-secondary/50 uppercase tracking-wider">
              {state.gameType === "needle" ? "today's track" : "today's album"}
            </span>
            <h3 className="mediumText text-secondary leading-tight break-words">
              {state.solution.title}
            </h3>
            <p className="smallText text-secondary/75">
              <Link
                href={`/artist/${encodeURIComponent(state.solution.artist)}`}
                className="hover:underline hover:text-secondary transition-colors"
              >
                {state.solution.artist}
              </Link>
              {state.solution.releaseYear ? (
                <span className="text-secondary/45"> • {state.solution.releaseYear}</span>
              ) : null}
            </p>
            <div className="pt-1 flex flex-wrap items-center gap-3">
              <Link
                href={solutionHref}
                className="extraSmallText text-secondary underline underline-offset-4 hover:opacity-75 transition-opacity"
              >
                {state.solution.albumId ? "View album details →" : "Explore artist →"}
              </Link>
              {otherState.status === "in_progress" && (
                <button
                  type="button"
                  onClick={() => handleSelectTab(otherGame)}
                  className="extraSmallText text-secondary/70 hover:text-secondary underline underline-offset-4 transition-colors cursor-pointer"
                >
                  Play {otherGame} next →
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Streak Stats & 4-Step Medal Ladder */}
        {stats && (
          <div className="p-4 rounded-[0.45vw] border border-secondary/15 bg-primary space-y-4">
            <div className="grid grid-cols-3 gap-3 text-center">
              <div className="p-2.5 rounded-[0.35vw] bg-secondary/[0.03] border border-secondary/10">
                <div className="mediumText text-secondary tracking-normal">
                  {stats.currentStreak}d
                </div>
                <div className="detailText text-secondary/55 mt-1">current streak</div>
              </div>
              <div className="p-2.5 rounded-[0.35vw] bg-secondary/[0.03] border border-secondary/10">
                <div className="mediumText text-secondary tracking-normal">
                  {stats.bestStreak}d
                </div>
                <div className="detailText text-secondary/55 mt-1">best streak</div>
              </div>
              <div className="p-2.5 rounded-[0.35vw] bg-secondary/[0.03] border border-secondary/10">
                <div className="mediumText text-secondary tracking-normal">
                  {stats.winRate}%
                </div>
                <div className="detailText text-secondary/55 mt-1">
                  win rate ({stats.totalWon}/{stats.totalPlayed})
                </div>
              </div>
            </div>

            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="extraSmallTextBold text-secondary/70 lowercase">
                  {state.gameType} medal ladder
                </span>
                <span className="detailText text-secondary/55 tracking-normal">
                  {highestTier >= 90
                    ? "Legend tier unlocked"
                    : nextTier
                      ? `${daysRemaining} more ${daysRemaining === 1 ? "day" : "days"} to ${nextTier}d medal`
                      : "Keep your streak alive"}
                </span>
              </div>

              <div className="grid grid-cols-4 gap-2">
                {STREAK_TIERS.map((tier) => {
                  const meta = tierMetaMap[tier as UnlockedStreakTier];
                  const unlocked = highestTier >= tier;
                  return (
                    <div
                      key={tier}
                      title={meta.title}
                      className={`flex flex-col items-center justify-center gap-1 py-2.5 px-2 rounded-[0.35vw] border text-center transition-all ${
                        unlocked
                          ? `border-transparent ${meta.className} drop-shadow-soft`
                          : "border-secondary/15 bg-secondary/[0.02] text-secondary/40"
                      }`}
                    >
                      <div className="inline-flex items-center gap-1 text-xs font-semibold tracking-normal">
                        {state.gameType === "needle" ? (
                          <NeedleBadgeIcon className="w-3 h-3 shrink-0" />
                        ) : (
                          <SleeveBadgeIcon className="w-3 h-3 shrink-0" />
                        )}
                        <span>{meta.label}</span>
                      </div>
                      <span
                        className={`text-[10px] tracking-normal ${
                          unlocked ? "opacity-90" : "opacity-60"
                        }`}
                      >
                        {unlocked ? meta.name : "Locked"}
                      </span>
                    </div>
                  );
                })}
              </div>

              <div className="flex items-center justify-between pt-1">
                <span className="detailText text-secondary/45">
                  Unlocked medals stay permanently in your collection.
                </span>
                <Link
                  href="/settings"
                  className="detailText text-secondary/70 hover:text-secondary underline underline-offset-4 transition-colors"
                >
                  Badge settings →
                </Link>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  };

  const renderLeaderboardRow = (entry: GameLeaderboardEntry) => {
    const rankLabel = String(entry.rank).padStart(2, "0");
    const rankAccentClass =
      entry.rank === 1
        ? "bg-yellow text-secondary border border-secondary/20 font-semibold"
        : entry.rank === 2
          ? "bg-secondary/15 text-secondary font-semibold"
          : entry.rank === 3
            ? "bg-[#F97316]/20 text-secondary font-semibold"
            : "text-secondary/50";

    return (
      <div
        key={entry.userId}
        className={`flex items-center justify-between gap-3 px-4 py-3 transition-colors ${
          entry.isCurrentUser ? "bg-secondary/[0.04]" : "hover:bg-secondary/[0.02]"
        }`}
      >
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <span
            className={`w-7 h-7 rounded-[0.25vw] inline-flex items-center justify-center text-xs font-mono tracking-normal shrink-0 ${rankAccentClass}`}
          >
            {rankLabel}
          </span>

          <Link
            href={`/@${entry.username}`}
            className="w-9 h-9 rounded-full overflow-clip border border-secondary/15 hover:border-secondary/45 transition-colors shrink-0 block"
            title={`@${entry.username}`}
          >
            <UserAvatar
              avatarUrl={entry.avatarUrl}
              displayName={entry.displayName || entry.username}
              themeKey={entry.themeKey}
              textClassName="text-xs font-bold leading-none"
            />
          </Link>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
              <Link
                href={`/@${entry.username}`}
                className="extraSmallText font-medium text-secondary hover:underline truncate max-w-full"
              >
                {entry.displayName}
              </Link>
              <StreakBadges
                needleTier={entry.badges.needleTier}
                sleeveTier={entry.badges.sleeveTier}
                size="sm"
              />
              {entry.isCurrentUser && (
                <span className="px-1.5 py-[1px] rounded-[3px] bg-secondary/10 text-secondary/70 text-[10px] font-medium tracking-normal shrink-0">
                  you
                </span>
              )}
            </div>
            <Link
              href={`/@${entry.username}`}
              className="detailText text-secondary/50 hover:text-secondary/80 transition-colors block truncate"
            >
              @{entry.username}
            </Link>
          </div>
        </div>

        <div className="flex flex-col items-end gap-1 shrink-0 text-right">
          <span
            className={`px-2 py-0.5 rounded-[0.25vw] text-[11px] font-mono tracking-normal leading-tight ${
              entry.currentStreak > 0
                ? "bg-[#10B981]/15 border border-[#10B981]/35 text-[#059669] font-semibold"
                : "bg-secondary/[0.05] border border-secondary/10 text-secondary/55"
            }`}
          >
            {entry.currentStreak > 0 ? `${entry.currentStreak}d active` : "0d"}
          </span>
          <span className="detailText text-secondary/55 font-mono tracking-normal whitespace-nowrap">
            best {entry.bestStreak}d · {entry.totalWon} wins
          </span>
        </div>
      </div>
    );
  };

  const activeLeaderboard =
    activeTab === "needle" ? leaderboards.needle : leaderboards.sleeve;
  const showDetachedCurrentUser = Boolean(
    activeLeaderboard.currentUserEntry &&
      !activeLeaderboard.entries.some(
        (entry) => entry.userId === activeLeaderboard.currentUserEntry?.userId
      )
  );

  const unlockedPercent = Math.min(100, (unlockedSeconds / TOTAL_CLIP_SECONDS) * 100);
  const playheadPercent = Math.min(
    unlockedPercent,
    (audioCurrentTime / TOTAL_CLIP_SECONDS) * 100
  );

  return (
    <div className="site-frame text-secondary">
      <div className="site-layout">
        <div className="app">
          <div className="route-surface">
            {/* Editorial Fixed Header */}
            <header className="header">
              <div className="layout-fixed layout-grid relative w-full z-30 mt-[4vw] sm:mt-[2vw] pointer-events-auto select-none">
                {/* Brand Wordmark */}
                <div className="mediumText col-span-3 flex justify-start items-center">
                  <Link
                    href={currentUser ? "/feed" : "/"}
                    className="nav-btn cursor-pointer text-left nav-blend"
                  >
                    musi5t
                  </Link>
                </div>

                {/* Center Navigation Group */}
                <div className="smallText col-span-5 justify-center items-center hidden sm:flex">
                  <span className="nav-group flex items-center gap-[0.5vw] nav-blend">
                    <Link href="/feed" className="nav-btn cursor-pointer">
                      Feed
                    </Link>
                    <span className="opacity-35">•</span>
                    <Link href="/lists" className="nav-btn cursor-pointer">
                      Lists
                    </Link>
                    <span className="opacity-35">•</span>
                    <Link href="/rankings" className="nav-btn cursor-pointer">
                      Rankings
                    </Link>
                    <span className="opacity-35">•</span>
                    <Link href="/releases" className="nav-btn cursor-pointer">
                      Releases
                    </Link>
                    <span className="opacity-35">•</span>
                    <button
                      type="button"
                      onClick={() => scrollTo("#games-top")}
                      className="nav-btn cursor-pointer font-medium underline underline-offset-4"
                    >
                      Games
                    </button>
                  </span>
                </div>

                {/* Right Actions */}
                <div className="col-span-3 sm:col-span-4 flex justify-end items-center gap-[2vw] sm:gap-[1vw]">
                  {currentUser ? (
                    <>
                      <NotificationsPopover className="nav-blend" />
                      <Link
                        href="/settings"
                        className="hidden sm:inline-block nav-blend opacity-70 hover:opacity-100 text-[3.2vw] sm:text-[0.85vw] font-medium transition-opacity"
                      >
                        Settings
                      </Link>
                      <div className="hidden sm:inline-block">
                        <LogoutButton className="nav-blend opacity-70 hover:opacity-100 text-[3.2vw] sm:text-[0.85vw] font-medium transition-opacity cursor-pointer" />
                      </div>
                      <Link
                        href={`/@${currentUser.username}`}
                        className="w-[8vw] h-[8vw] sm:w-[2.2vw] sm:h-[2.2vw] rounded-full overflow-clip border border-current/25 hover:border-current transition-all drop-shadow flex items-center justify-center shrink-0 group"
                        title={`@${currentUser.username}`}
                      >
                        <UserAvatar
                          avatarUrl={currentUser.avatarUrl}
                          displayName={currentUser.displayName || currentUser.username}
                          themeKey={currentUser.themeKey}
                          textClassName="text-[3.2vw] sm:text-[0.8vw] font-bold leading-none"
                        />
                      </Link>
                      <MobileMenuButton onClick={() => setIsMobileMenuOpen(true)} />
                    </>
                  ) : (
                    <>
                      <Link
                        href="/login"
                        className="hidden sm:inline-block nav-blend opacity-70 hover:opacity-100 text-[3.2vw] sm:text-[0.85vw] font-medium transition-opacity"
                      >
                        Sign in
                      </Link>
                      <div className="hidden sm:block drop-shadow rounded-[1vw] sm:rounded-[0.25vw]">
                        <Link href="/register" className="main-btn smallText">
                          <span className="main-btn__icon" aria-hidden="true" />
                          <span className="main-btn__label">
                            <span className="main-btn__clip">
                              <span className="main-btn__from">Join musi5t</span>
                              <span className="main-btn__to" aria-hidden="true">
                                Join musi5t
                              </span>
                            </span>
                          </span>
                        </Link>
                      </div>
                      <MobileMenuButton onClick={() => setIsMobileMenuOpen(true)} />
                    </>
                  )}
                </div>
              </div>
            </header>

            {/* Scrollable Container managed by Lenis */}
            <main
              id="swup"
              ref={mainRef}
              className="transition-swup hide-scrollbar bg-primary text-secondary"
              tabIndex={-1}
            >
              <div ref={contentRef} className="layout-content bg-primary text-secondary">
                <section
                  id="games-top"
                  data-nav-color="secondary"
                  className="w-full min-h-lvh pt-[22vw] sm:pt-[9vw] pb-[10vw] sm:pb-[6vw]"
                >
                  <div className="layout-grid">
                    <div className="col-span-full sm:col-start-3 sm:col-span-8">
                      {/* Editorial Hero Bar */}
                      <div className="flex flex-col gap-4 pb-6 mb-6 border-b border-secondary/15">
                        <div className="flex flex-wrap items-end justify-between gap-4">
                          <div className="space-y-1.5">
                            <div className="flex items-center gap-3">
                              <div className="drop-shadow rounded-[0.25vw]">
                                <div className="sm:w-[1.8vw] sm:h-[1.8vw] w-[5vw] h-[5vw] sm:rounded-[0.2vw] rounded-[0.5vw] bg-yellow" />
                              </div>
                              <h1 className="largeText lowercase">daily games</h1>
                            </div>
                            <p className="smallText text-secondary/60">
                              two daily music rituals · unlock permanent streak medals next to your name
                            </p>
                          </div>

                          <div className="flex items-center gap-2.5 flex-wrap">
                            <span className="px-2.5 py-1 rounded-[0.3vw] border border-secondary/15 bg-secondary/[0.03] extraSmallText text-secondary tracking-normal">
                              #{challengeNumber} · {dateKey}
                            </span>
                            <span
                              className="px-2.5 py-1 rounded-[0.3vw] border border-secondary/15 bg-secondary text-primary extraSmallText font-mono tracking-normal"
                              title="Time until next daily reset"
                            >
                              next in {formatCountdown(secondsLeft)}
                            </span>
                          </div>
                        </div>

                        {/* Tab Switcher: needle / sleeve */}
                        <div
                          role="tablist"
                          aria-label="Daily games"
                          className="grid grid-cols-2 gap-3 pt-2"
                        >
                          <button
                            type="button"
                            role="tab"
                            aria-selected={activeTab === "needle"}
                            onClick={() => handleSelectTab("needle")}
                            className={`flex items-center justify-between gap-3 p-3.5 sm:p-4 rounded-[0.45vw] border text-left transition-all cursor-pointer ${
                              activeTab === "needle"
                                ? "border-secondary bg-secondary text-primary drop-shadow-soft"
                                : "border-secondary/15 bg-primary hover:border-secondary/35 text-secondary"
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <NeedleBadgeIcon className="w-4 h-4 shrink-0" />
                                <span className="smallText font-medium lowercase">needle</span>
                              </div>
                              <p
                                className={`detailText mt-1 truncate ${
                                  activeTab === "needle" ? "text-primary/70" : "text-secondary/55"
                                }`}
                              >
                                daily track · 3s → 10s → 20s
                              </p>
                            </div>
                            {renderTabStatusDot(needleState)}
                          </button>

                          <button
                            type="button"
                            role="tab"
                            aria-selected={activeTab === "sleeve"}
                            onClick={() => handleSelectTab("sleeve")}
                            className={`flex items-center justify-between gap-3 p-3.5 sm:p-4 rounded-[0.45vw] border text-left transition-all cursor-pointer ${
                              activeTab === "sleeve"
                                ? "border-secondary bg-secondary text-primary drop-shadow-soft"
                                : "border-secondary/15 bg-primary hover:border-secondary/35 text-secondary"
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <SleeveBadgeIcon className="w-4 h-4 shrink-0" />
                                <span className="smallText font-medium lowercase">sleeve</span>
                              </div>
                              <p
                                className={`detailText mt-1 truncate ${
                                  activeTab === "sleeve" ? "text-primary/70" : "text-secondary/55"
                                }`}
                              >
                                daily cover · 3 blur levels
                              </p>
                            </div>
                            {renderTabStatusDot(sleeveState)}
                          </button>
                        </div>
                      </div>

                      {/* Persistent hidden audio element for needle */}
                      {needleState.audioUrl && (
                        <audio
                          ref={audioRef}
                          src={needleState.audioUrl}
                          preload="metadata"
                          onTimeUpdate={() => {
                            const audio = audioRef.current;
                            if (!audio) return;
                            if (audio.currentTime >= unlockedSeconds) {
                              audio.pause();
                              audio.currentTime = 0;
                              setAudioCurrentTime(0);
                              setIsAudioPlaying(false);
                            }
                          }}
                          onEnded={() => {
                            setIsAudioPlaying(false);
                            setAudioCurrentTime(0);
                          }}
                          onWaiting={() => {
                            if (isAudioPlaying) setIsAudioLoading(true);
                          }}
                          onPlaying={() => {
                            setIsAudioLoading(false);
                            setIsAudioPlaying(true);
                          }}
                          onError={() => {
                            setIsAudioPlaying(false);
                            setIsAudioLoading(false);
                            setAudioError("Today's audio preview could not be loaded.");
                          }}
                        />
                      )}

                      {/* ACTIVE PANEL: NEEDLE */}
                      {activeTab === "needle" && (
                        <div
                          role="tabpanel"
                          aria-label="needle daily track game"
                          className="bg-primary border border-secondary/15 rounded-[0.5vw] drop-shadow-soft p-5 sm:p-7 space-y-6"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <h2 className="mediumText lowercase">needle</h2>
                              <p className="extraSmallText text-secondary/60 mt-1">
                                identify today&apos;s track in 3 tries. each skip or miss unlocks a longer clip.
                              </p>
                            </div>
                            <span className="px-2.5 py-1 rounded-[0.3vw] bg-yellow/35 border border-secondary/15 detailText text-secondary tracking-normal font-medium">
                              {needleState.status === "in_progress"
                                ? `${unlockedSeconds}s unlocked`
                                : "full 30s preview"}
                            </span>
                          </div>

                          {/* Custom Progressive Audio Player */}
                          <div className="p-4 sm:p-5 rounded-[0.45vw] border border-secondary/15 bg-secondary/[0.025] space-y-4">
                            {/* Timeline Bar (30s scale with 3s, 10s, 20s markers) */}
                            <div className="space-y-2">
                              <div
                                role="slider"
                                aria-label="Audio preview timeline"
                                aria-valuemin={0}
                                aria-valuemax={unlockedSeconds}
                                aria-valuenow={Number(audioCurrentTime.toFixed(1))}
                                tabIndex={0}
                                onClick={handleTimelineSeek}
                                className="relative h-9 rounded-[0.3vw] border border-secondary/20 bg-secondary/[0.06] overflow-clip cursor-pointer select-none"
                              >
                                {/* Unlocked Region */}
                                <div
                                  className="absolute inset-y-0 left-0 bg-yellow/35 transition-all duration-300"
                                  style={{ width: `${unlockedPercent}%` }}
                                />

                                {/* Live Playhead Progress */}
                                <div
                                  className="absolute inset-y-0 left-0 bg-[#F97316] transition-[width] duration-75"
                                  style={{ width: `${playheadPercent}%` }}
                                />

                                {/* Stage Dividers at 3s, 10s, 20s */}
                                {NEEDLE_WINDOWS_SECONDS.map((sec) => {
                                  const leftPct = (sec / TOTAL_CLIP_SECONDS) * 100;
                                  return (
                                    <div
                                      key={sec}
                                      className="absolute inset-y-0 w-[1.5px] bg-secondary/35 pointer-events-none"
                                      style={{ left: `${leftPct}%` }}
                                    />
                                  );
                                })}

                                {/* Playhead Needle Line */}
                                {playheadPercent > 0 && (
                                  <div
                                    className="absolute inset-y-0 w-[2px] bg-secondary pointer-events-none"
                                    style={{ left: `${playheadPercent}%` }}
                                  />
                                )}
                              </div>

                              {/* Scale Labels */}
                              <div className="relative h-4 text-[11px] font-mono tracking-normal text-secondary/50 select-none">
                                <span className="absolute left-0">0s</span>
                                <span
                                  className={`absolute -translate-x-1/2 ${
                                    unlockedSeconds >= 3 ? "text-secondary font-medium" : ""
                                  }`}
                                  style={{ left: "10%" }}
                                >
                                  3s
                                </span>
                                <span
                                  className={`absolute -translate-x-1/2 ${
                                    unlockedSeconds >= 10 ? "text-secondary font-medium" : ""
                                  }`}
                                  style={{ left: "33.33%" }}
                                >
                                  10s
                                </span>
                                <span
                                  className={`absolute -translate-x-1/2 ${
                                    unlockedSeconds >= 20 ? "text-secondary font-medium" : ""
                                  }`}
                                  style={{ left: "66.67%" }}
                                >
                                  20s
                                </span>
                                <span
                                  className={`absolute right-0 ${
                                    unlockedSeconds >= 30 ? "text-secondary font-medium" : ""
                                  }`}
                                >
                                  30s
                                </span>
                              </div>
                            </div>

                            {/* Tactile Play/Stop Row */}
                            <div className="flex flex-wrap items-center justify-between gap-3">
                              <button
                                type="button"
                                onClick={handleToggleNeedlePlay}
                                disabled={isAudioLoading}
                                className="inline-flex items-center gap-2.5 px-5 py-2.5 rounded-[0.35vw] bg-secondary text-primary hover:bg-secondary/85 disabled:opacity-60 transition-colors cursor-pointer drop-shadow"
                              >
                                {isAudioLoading ? (
                                  <span className="w-3.5 h-3.5 rounded-full border-2 border-primary/35 border-t-primary animate-spin" />
                                ) : isAudioPlaying ? (
                                  <svg
                                    className="w-3.5 h-3.5 fill-current"
                                    viewBox="0 0 16 16"
                                    aria-hidden="true"
                                  >
                                    <rect x="3" y="3" width="10" height="10" rx="1.5" />
                                  </svg>
                                ) : (
                                  <svg
                                    className="w-3.5 h-3.5 fill-current"
                                    viewBox="0 0 16 16"
                                    aria-hidden="true"
                                  >
                                    <path d="M4 2.5L13.5 8L4 13.5V2.5Z" />
                                  </svg>
                                )}
                                <span className="extraSmallText font-medium tracking-normal">
                                  {isAudioLoading
                                    ? "Loading clip..."
                                    : isAudioPlaying
                                      ? "Stop"
                                      : `Play ${unlockedSeconds}s clip`}
                                </span>
                              </button>

                              <span className="detailText font-mono tracking-normal text-secondary/65">
                                {formatSecondsDisplay(audioCurrentTime)} / 0:
                                {String(unlockedSeconds).padStart(2, "0")}
                              </span>
                            </div>

                            {audioError && (
                              <p className="detailText text-[#E11D48]">{audioError}</p>
                            )}
                          </div>

                          {/* 3 Attempt Rows */}
                          {renderAttemptRows(needleState)}

                          {/* Guess Input / Unauthenticated CTA */}
                          {needleState.status === "in_progress" && (
                            currentUser ? (
                              <form
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  void submitGuess("needle");
                                }}
                                className="space-y-3 pt-1"
                              >
                                <div ref={needleSearchBoxRef} className="relative">
                                  <label
                                    htmlFor="needle-guess-input"
                                    className="block detailText text-secondary/60 mb-1.5"
                                  >
                                    search catalog or type a track title
                                  </label>
                                  <div className="relative">
                                    <input
                                      id="needle-guess-input"
                                      type="text"
                                      value={needleInput}
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        setNeedleInput(val);
                                        setSelectedSong(null);
                                        setNeedleError(null);
                                        if (val.trim().length < 2) {
                                          setSongSuggestions([]);
                                          setLoadingSongs(false);
                                          setSongDropdownOpen(false);
                                        }
                                      }}
                                      onFocus={() => {
                                        if (songSuggestions.length > 0 && !selectedSong) {
                                          setSongDropdownOpen(true);
                                        }
                                      }}
                                      placeholder="e.g. Paranoid Android — Radiohead"
                                      autoComplete="off"
                                      className="w-full bg-secondary/[0.04] border border-secondary/20 rounded-[0.35vw] px-3.5 py-2.5 smallText text-secondary placeholder:text-secondary/35 focus:outline-none focus:border-secondary transition-colors"
                                    />
                                    {loadingSongs && (
                                      <span className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 rounded-full border-2 border-secondary/25 border-t-secondary animate-spin" />
                                    )}
                                  </div>

                                  {selectedSong && (
                                    <div className="mt-1.5 flex items-center justify-between gap-2 px-3 py-1.5 rounded-[0.3vw] bg-yellow/25 border border-secondary/15">
                                      <span className="detailText text-secondary truncate">
                                        Selected: <strong>{selectedSong.title}</strong> —{" "}
                                        {selectedSong.artist}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setSelectedSong(null);
                                          setNeedleInput("");
                                        }}
                                        className="detailText text-secondary/60 hover:text-secondary cursor-pointer shrink-0"
                                      >
                                        Clear
                                      </button>
                                    </div>
                                  )}

                                  {/* Autocomplete Dropdown */}
                                  {songDropdownOpen && songSuggestions.length > 0 && (
                                    <div
                                      data-lenis-prevent
                                      className="absolute left-0 right-0 mt-1.5 z-30 bg-primary border border-secondary/20 rounded-[0.4vw] drop-shadow-soft max-h-64 overflow-y-auto touch-pan-y divide-y divide-secondary/10"
                                    >
                                      {songSuggestions.map((song) => (
                                        <button
                                          key={song.id}
                                          type="button"
                                          onClick={() => {
                                            setSelectedSong({
                                              title: song.title,
                                              artist: song.artistName,
                                            });
                                            setNeedleInput(`${song.title} — ${song.artistName}`);
                                            setSongDropdownOpen(false);
                                          }}
                                          className="w-full flex items-center gap-3 px-3 py-2.5 text-left hover:bg-secondary/[0.05] transition-colors cursor-pointer"
                                        >
                                          <div className="w-9 h-9 rounded-[0.25vw] overflow-clip bg-secondary/10 border border-secondary/10 shrink-0">
                                            {/* eslint-disable-next-line @next/next/no-img-element */}
                                            <img
                                              src={song.coverUrl || "/images/musi5t/vinyl_player.webp"}
                                              alt=""
                                              draggable={false}
                                              className="w-full h-full object-cover pointer-events-none select-none"
                                            />
                                          </div>
                                          <div className="min-w-0 flex-1">
                                            <div className="extraSmallText font-medium text-secondary truncate">
                                              {song.title}
                                            </div>
                                            <div className="detailText text-secondary/55 truncate">
                                              {song.artistName}
                                            </div>
                                          </div>
                                        </button>
                                      ))}
                                    </div>
                                  )}
                                </div>

                                {needleError && (
                                  <p className="detailText text-[#E11D48]">{needleError}</p>
                                )}

                                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                                  <button
                                    type="submit"
                                    disabled={
                                      submittingNeedle ||
                                      (!selectedSong && needleInput.trim().length === 0)
                                    }
                                    className="px-5 py-2.5 rounded-[0.35vw] bg-yellow text-secondary font-medium extraSmallText border border-secondary/20 hover:brightness-95 disabled:opacity-45 transition-all cursor-pointer drop-shadow"
                                  >
                                    {submittingNeedle ? "Checking..." : "Submit guess"}
                                  </button>

                                  <button
                                    type="button"
                                    disabled={submittingNeedle}
                                    onClick={() => void submitGuess("needle", { skip: true })}
                                    className="px-4 py-2.5 rounded-[0.35vw] border border-secondary/20 hover:border-secondary bg-primary hover:bg-secondary/[0.04] extraSmallText text-secondary/80 hover:text-secondary disabled:opacity-45 transition-colors cursor-pointer"
                                  >
                                    {needleState.triesUsed >= MAX_TRIES - 1
                                      ? "Give up"
                                      : "Skip (+longer clip)"}
                                  </button>
                                </div>
                              </form>
                            ) : (
                              <div className="p-4 sm:p-5 rounded-[0.45vw] border border-secondary/15 bg-secondary/[0.03] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                                <div className="space-y-1">
                                  <p className="smallText font-medium text-secondary">
                                    Sign in to submit guesses and earn streak medals
                                  </p>
                                  <p className="detailText text-secondary/60">
                                    Build 7d, 15d, 30d, and 90d medals displayed next to your name across musi5t.
                                  </p>
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                  <Link
                                    href="/login"
                                    className="px-4 py-2 rounded-[0.35vw] bg-secondary text-primary extraSmallText font-medium hover:opacity-90 transition-opacity"
                                  >
                                    Sign in
                                  </Link>
                                  <Link
                                    href="/register"
                                    className="px-4 py-2 rounded-[0.35vw] border border-secondary/20 hover:border-secondary extraSmallText text-secondary transition-colors"
                                  >
                                    Join
                                  </Link>
                                </div>
                              </div>
                            )
                          )}

                          {/* Completion Card */}
                          {renderCompletionCard(needleState)}
                        </div>
                      )}

                      {/* ACTIVE PANEL: SLEEVE */}
                      {activeTab === "sleeve" && (
                        <div
                          role="tabpanel"
                          aria-label="sleeve daily cover game"
                          className="bg-primary border border-secondary/15 rounded-[0.5vw] drop-shadow-soft p-5 sm:p-7 space-y-6"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <h2 className="mediumText lowercase">sleeve</h2>
                              <p className="extraSmallText text-secondary/60 mt-1">
                                recognize today&apos;s album cover in 3 tries. each skip or miss sharpens the sleeve.
                              </p>
                            </div>
                            <span className="px-2.5 py-1 rounded-[0.3vw] bg-[#06B6D4]/20 border border-secondary/15 detailText text-secondary tracking-normal font-medium">
                              {getBlurStageLabel(sleeveState)}
                            </span>
                          </div>

                          {/* Square Editorial Vinyl Frame (strictly overflow-clip) */}
                          <div className="w-full max-w-[360px] sm:max-w-[400px] mx-auto">
                            <div className="aspect-square w-full rounded-[0.5vw] overflow-clip border border-secondary/15 drop-shadow-soft bg-secondary/5 relative select-none">
                              {sleeveState.coverProxyUrl ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img
                                  key={sleeveState.coverProxyUrl}
                                  src={sleeveState.coverProxyUrl}
                                  alt={
                                    sleeveState.status !== "in_progress" && sleeveState.solution
                                      ? `${sleeveState.solution.title} by ${sleeveState.solution.artist}`
                                      : "Daily blurred album sleeve"
                                  }
                                  draggable={false}
                                  onLoad={() => setCoverLoading(false)}
                                  onError={() => setCoverLoading(false)}
                                  className="w-full h-full object-cover pointer-events-none select-none"
                                />
                              ) : (
                                <div className="w-full h-full flex items-center justify-center text-secondary/40 extraSmallText">
                                  Cover unavailable
                                </div>
                              )}

                              {coverLoading && (
                                <div className="absolute inset-0 bg-primary/45 backdrop-blur-xs flex items-center justify-center pointer-events-none">
                                  <span className="w-6 h-6 rounded-full border-2 border-secondary/25 border-t-secondary animate-spin" />
                                </div>
                              )}

                              {/* Blur Stage Badge Overlay */}
                              <div className="absolute top-3 right-3 px-2.5 py-1 rounded-[0.25vw] bg-secondary/85 text-primary text-[11px] font-mono tracking-normal pointer-events-none">
                                {getBlurStageLabel(sleeveState)}
                              </div>
                            </div>
                          </div>

                          {/* 3 Attempt Rows */}
                          {renderAttemptRows(sleeveState)}

                          {/* Guess Input / Unauthenticated CTA */}
                          {sleeveState.status === "in_progress" && (
                            currentUser ? (
                              <form
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  void submitGuess("sleeve");
                                }}
                                className="space-y-3 pt-1"
                              >
                                <div ref={sleeveSearchBoxRef} className="relative">
                                  <label
                                    htmlFor="sleeve-guess-input"
                                    className="block detailText text-secondary/60 mb-1.5"
                                  >
                                    search catalog or type an album title
                                  </label>
                                  <div className="relative">
                                    <input
                                      id="sleeve-guess-input"
                                      type="text"
                                      value={sleeveInput}
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        setSleeveInput(val);
                                        setSelectedAlbum(null);
                                        setSleeveError(null);
                                        if (val.trim().length < 2) {
                                          setAlbumSuggestions([]);
                                          setLoadingAlbums(false);
                                          setAlbumDropdownOpen(false);
                                        }
                                      }}
                                      onFocus={() => {
                                        if (albumSuggestions.length > 0 && !selectedAlbum) {
                                          setAlbumDropdownOpen(true);
                                        }
                                      }}
                                      placeholder="e.g. Kid A — Radiohead"
                                      autoComplete="off"
                                      className="w-full bg-secondary/[0.04] border border-secondary/20 rounded-[0.35vw] px-3.5 py-2.5 smallText text-secondary placeholder:text-secondary/35 focus:outline-none focus:border-secondary transition-colors"
                                    />
                                    {loadingAlbums && (
                                      <span className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 rounded-full border-2 border-secondary/25 border-t-secondary animate-spin" />
                                    )}
                                  </div>

                                  {selectedAlbum && (
                                    <div className="mt-1.5 flex items-center justify-between gap-2 px-3 py-1.5 rounded-[0.3vw] bg-[#06B6D4]/15 border border-secondary/15">
                                      <span className="detailText text-secondary truncate">
                                        Selected: <strong>{selectedAlbum.title}</strong> —{" "}
                                        {selectedAlbum.artist}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setSelectedAlbum(null);
                                          setSleeveInput("");
                                        }}
                                        className="detailText text-secondary/60 hover:text-secondary cursor-pointer shrink-0"
                                      >
                                        Clear
                                      </button>
                                    </div>
                                  )}

                                  {/* Autocomplete Dropdown */}
                                  {albumDropdownOpen && albumSuggestions.length > 0 && (
                                    <div
                                      data-lenis-prevent
                                      className="absolute left-0 right-0 mt-1.5 z-30 bg-primary border border-secondary/20 rounded-[0.4vw] drop-shadow-soft max-h-64 overflow-y-auto touch-pan-y divide-y divide-secondary/10"
                                    >
                                      {albumSuggestions.map((album) => (
                                        <button
                                          key={album.id}
                                          type="button"
                                          onClick={() => {
                                            setSelectedAlbum({
                                              title: album.title,
                                              artist: album.artistName,
                                            });
                                            setSleeveInput(`${album.title} — ${album.artistName}`);
                                            setAlbumDropdownOpen(false);
                                          }}
                                          className="w-full flex items-center gap-3 px-3 py-2.5 text-left hover:bg-secondary/[0.05] transition-colors cursor-pointer"
                                        >
                                          <div className="w-9 h-9 rounded-[0.25vw] overflow-clip bg-secondary/10 border border-secondary/10 shrink-0">
                                            {/* eslint-disable-next-line @next/next/no-img-element */}
                                            <img
                                              src={
                                                album.defaultCoverUrl ||
                                                "/images/musi5t/vinyl_player.webp"
                                              }
                                              alt=""
                                              draggable={false}
                                              className="w-full h-full object-cover pointer-events-none select-none"
                                            />
                                          </div>
                                          <div className="min-w-0 flex-1">
                                            <div className="extraSmallText font-medium text-secondary truncate">
                                              {album.title}
                                            </div>
                                            <div className="detailText text-secondary/55 truncate">
                                              {album.artistName}
                                              {album.releaseYear ? ` · ${album.releaseYear}` : ""}
                                            </div>
                                          </div>
                                        </button>
                                      ))}
                                    </div>
                                  )}
                                </div>

                                {sleeveError && (
                                  <p className="detailText text-[#E11D48]">{sleeveError}</p>
                                )}

                                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                                  <button
                                    type="submit"
                                    disabled={
                                      submittingSleeve ||
                                      (!selectedAlbum && sleeveInput.trim().length === 0)
                                    }
                                    className="px-5 py-2.5 rounded-[0.35vw] bg-yellow text-secondary font-medium extraSmallText border border-secondary/20 hover:brightness-95 disabled:opacity-45 transition-all cursor-pointer drop-shadow"
                                  >
                                    {submittingSleeve ? "Checking..." : "Submit guess"}
                                  </button>

                                  <button
                                    type="button"
                                    disabled={submittingSleeve}
                                    onClick={() => void submitGuess("sleeve", { skip: true })}
                                    className="px-4 py-2.5 rounded-[0.35vw] border border-secondary/20 hover:border-secondary bg-primary hover:bg-secondary/[0.04] extraSmallText text-secondary/80 hover:text-secondary disabled:opacity-45 transition-colors cursor-pointer"
                                  >
                                    {sleeveState.triesUsed >= MAX_TRIES - 1
                                      ? "Give up"
                                      : "Skip (clearer cover)"}
                                  </button>
                                </div>
                              </form>
                            ) : (
                              <div className="p-4 sm:p-5 rounded-[0.45vw] border border-secondary/15 bg-secondary/[0.03] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                                <div className="space-y-1">
                                  <p className="smallText font-medium text-secondary">
                                    Sign in to guess today&apos;s sleeve and build your streak
                                  </p>
                                  <p className="detailText text-secondary/60">
                                    Unlock 7d, 15d, 30d, and 90d sleeve medals shown across feeds, lists, and profiles.
                                  </p>
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                  <Link
                                    href="/login"
                                    className="px-4 py-2 rounded-[0.35vw] bg-secondary text-primary extraSmallText font-medium hover:opacity-90 transition-opacity"
                                  >
                                    Sign in
                                  </Link>
                                  <Link
                                    href="/register"
                                    className="px-4 py-2 rounded-[0.35vw] border border-secondary/20 hover:border-secondary extraSmallText text-secondary transition-colors"
                                  >
                                    Join
                                  </Link>
                                </div>
                              </div>
                            )
                          )}

                          {/* Completion Card */}
                          {renderCompletionCard(sleeveState)}
                        </div>
                      )}

                      {/* Community Streak Leaderboard */}
                      <section
                        aria-label={`streak leaderboard for ${activeTab}`}
                        className="mt-8 border border-secondary/15 rounded-[0.4vw] bg-primary drop-shadow-soft"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-5 py-4 border-b border-secondary/15">
                          <div className="flex items-center gap-2 min-w-0">
                            {activeTab === "needle" ? (
                              <NeedleBadgeIcon className="w-4 h-4 text-secondary shrink-0" />
                            ) : (
                              <SleeveBadgeIcon className="w-4 h-4 text-secondary shrink-0" />
                            )}
                            <h2 className="smallText font-medium text-secondary lowercase truncate">
                              streak leaderboard — {activeTab}
                            </h2>
                          </div>
                          <span className="detailText text-secondary/50 tracking-normal">
                            top streaks · community
                          </span>
                        </div>

                        {activeLeaderboard.entries.length === 0 ? (
                          <div className="px-5 py-8 text-center">
                            <p className="extraSmallText text-secondary/55">
                              No streaks recorded yet. Win today&apos;s {activeTab} to claim #01.
                            </p>
                          </div>
                        ) : (
                          <div className="divide-y divide-secondary/10">
                            {activeLeaderboard.entries.map((entry) =>
                              renderLeaderboardRow(entry)
                            )}

                            {showDetachedCurrentUser && activeLeaderboard.currentUserEntry && (
                              <div className="border-t border-dashed border-secondary/25">
                                {renderLeaderboardRow(activeLeaderboard.currentUserEntry)}
                              </div>
                            )}
                          </div>
                        )}
                      </section>
                    </div>
                  </div>
                </section>

                {/* Editorial Dark Footer */}
                <footer
                  data-nav-color="primary"
                  className="bg-secondary text-primary layout-grid py-[6vw] px-[var(--margin)] mt-[6vw] border-t border-primary/10 select-none"
                >
                  <div className="col-span-full sm:col-span-4 flex flex-col gap-[1.5vw] mb-[8vw] sm:mb-0">
                    <span className="extraSmallText text-primary/40 font-mono">
                      daily rituals
                    </span>
                    <div className="flex flex-col gap-[0.5vw]">
                      <Link
                        href="/feed"
                        className="footer-link-clip w-fit mediumText hover:text-yellow transition-colors duration-300"
                      >
                        community feed
                      </Link>
                      <Link
                        href="/lists"
                        className="footer-link-clip w-fit mediumText hover:text-yellow transition-colors duration-300"
                      >
                        curated lists
                      </Link>
                      <Link
                        href="/rankings"
                        className="footer-link-clip w-fit mediumText hover:text-yellow transition-colors duration-300"
                      >
                        rankings
                      </Link>
                    </div>
                  </div>

                  <div className="col-span-full sm:col-span-4 flex items-center justify-center mb-[8vw] sm:mb-0">
                    <button
                      type="button"
                      onClick={() => scrollTo("#games-top")}
                      className="back-to-top extraSmallText text-primary/60 hover:text-primary cursor-pointer hover:scale-105 transition-transform"
                    >
                      <span className="back-to-top__clip">
                        <span className="back-to-top__from">
                          <span className="back-to-top__arrow mr-1">↑</span>
                          <span className="back-to-top__label">back to top</span>
                        </span>
                        <span className="back-to-top__to" aria-hidden="true">
                          <span className="back-to-top__arrow mr-1">↑</span>
                          <span className="back-to-top__label">back to top</span>
                        </span>
                      </span>
                    </button>
                  </div>

                  <div className="col-span-full sm:col-span-4 flex flex-col sm:items-end justify-between gap-[1vw]">
                    <span className="detailText text-primary/40">
                      © 2026 musi5t. The album-centric social network.
                    </span>
                    <div className="flex gap-[1vw] detailText text-primary/50">
                      <Link href="/" className="hover:text-primary transition-colors">
                        overview
                      </Link>
                      <span>,</span>
                      <Link href="/releases" className="hover:text-primary transition-colors">
                        releases
                      </Link>
                      <span>,</span>
                      <Link href="/settings" className="hover:text-primary transition-colors">
                        settings
                      </Link>
                    </div>
                  </div>
                </footer>
              </div>
            </main>
          </div>
        </div>
      </div>

      {/* Mobile Navigation Drawer */}
      <MobileNavDrawer
        isOpen={isMobileMenuOpen}
        onClose={() => setIsMobileMenuOpen(false)}
        currentUser={currentUser}
        currentPath="/games"
      />
    </div>
  );
}
