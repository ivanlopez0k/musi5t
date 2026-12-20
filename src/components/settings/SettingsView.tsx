"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import Lenis from "lenis";
import { gsap, ScrollTrigger } from "@/lib/gsap";
import { setLenis, getLenis } from "@/lib/lenis-store";
import { setupNavColorTriggers } from "@/lib/nav-theme";
import { PaletteSelector, PROFILE_PALETTES } from "@/components/profile/PaletteSelector";
import { UserAvatar } from "@/components/ui/UserAvatar";
import { LogoutButton } from "@/components/ui/LogoutButton";
import { StreakBadges } from "@/components/games/StreakBadges";
import type { UserGameStatSummary } from "@/lib/games/types";

export interface ModeratedUserItem {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
}

interface SettingsViewProps {
  user: {
    id: string;
    email: string;
    username: string;
    displayName: string;
    bio: string | null;
    avatarUrl: string | null;
    themeKey: string;
    showNeedleBadge: boolean;
    showSleeveBadge: boolean;
    emailVerifiedAt?: Date | null;
  };
  initialMutedUsers: ModeratedUserItem[];
  initialBlockedUsers: ModeratedUserItem[];
  gameStats: {
    needle: UserGameStatSummary;
    sleeve: UserGameStatSummary;
  };
}

export function SettingsView({
  user,
  initialMutedUsers,
  initialBlockedUsers,
  gameStats,
}: SettingsViewProps) {
  const router = useRouter();
  const [displayName, setDisplayName] = useState(user.displayName);
  const [bio, setBio] = useState(user.bio || "");
  const [avatarUrl, setAvatarUrl] = useState(user.avatarUrl || "");
  const [themeKey, setThemeKey] = useState(user.themeKey || "lima");
  const [saving, setSaving] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [removingAvatar, setRemovingAvatar] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const [mutedUsers, setMutedUsers] = useState<ModeratedUserItem[]>(initialMutedUsers);
  const [blockedUsers, setBlockedUsers] = useState<ModeratedUserItem[]>(initialBlockedUsers);
  const [deletingAccount, setDeletingAccount] = useState(false);

  const [showNeedleBadge, setShowNeedleBadge] = useState<boolean>(user.showNeedleBadge);
  const [showSleeveBadge, setShowSleeveBadge] = useState<boolean>(user.showSleeveBadge);
  const [savingBadgeKey, setSavingBadgeKey] = useState<"needle" | "sleeve" | null>(null);
  const [badgeStatusMessage, setBadgeStatusMessage] = useState<string | null>(null);

  const mainRef = useRef<HTMLElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const activePalette =
    PROFILE_PALETTES.find((p) => p.key === themeKey) || PROFILE_PALETTES[0];

  // Lenis smooth scroll initialization (matching Home, Profile & Feed)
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

  const scrollTo = (hash: string) => {
    const lenis = getLenis();
    if (lenis) {
      lenis.scrollTo(hash, { duration: 1.2 });
    } else {
      document.querySelector(hash)?.scrollIntoView({ behavior: "smooth" });
    }
  };

  const handleAvatarFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploadingAvatar(true);
    setStatusMessage(null);

    try {
      const formData = new FormData();
      formData.append("file", file);

      const res = await fetch("/api/v1/users/avatar", {
        method: "POST",
        body: formData,
      });

      const data = await res.json();
      if (res.ok && data.avatarUrl) {
        setAvatarUrl(data.avatarUrl);
        setStatusMessage("Profile photo uploaded.");
        router.refresh();
      } else {
        setStatusMessage(data.error || "Failed to upload photo.");
      }
    } catch {
      setStatusMessage("Failed to upload photo.");
    } finally {
      setUploadingAvatar(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  };

  const handleRemoveAvatar = async () => {
    setRemovingAvatar(true);
    setStatusMessage(null);
    try {
      const res = await fetch("/api/v1/users/avatar", {
        method: "DELETE",
      });
      if (res.ok) {
        setAvatarUrl("");
        setStatusMessage("Profile photo removed.");
        router.refresh();
      } else {
        const data = await res.json();
        setStatusMessage(data.error || "Failed to remove photo.");
      }
    } catch {
      setStatusMessage("Failed to remove photo.");
    } finally {
      setRemovingAvatar(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setStatusMessage(null);

    try {
      const res = await fetch("/api/v1/users/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          displayName,
          bio,
          avatarUrl: avatarUrl.trim() || null,
          themeKey,
        }),
      });
      if (res.ok) {
        setStatusMessage("Profile settings saved.");
        router.refresh();
      } else {
        const data = await res.json();
        setStatusMessage(data.error || "Failed to save settings.");
      }
    } catch {
      setStatusMessage("Failed to save settings.");
    } finally {
      setSaving(false);
    }
  };

  const handleToggleBadgePref = async (gameType: "needle" | "sleeve") => {
    if (savingBadgeKey) return;

    const prevNeedle = showNeedleBadge;
    const prevSleeve = showSleeveBadge;
    const nextValue = gameType === "needle" ? !showNeedleBadge : !showSleeveBadge;

    if (gameType === "needle") {
      setShowNeedleBadge(nextValue);
    } else {
      setShowSleeveBadge(nextValue);
    }

    setSavingBadgeKey(gameType);
    setBadgeStatusMessage(null);

    try {
      const payload =
        gameType === "needle"
          ? { showNeedleBadge: nextValue }
          : { showSleeveBadge: nextValue };

      const res = await fetch("/api/v1/users/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (res.ok) {
        router.refresh();
      } else {
        setShowNeedleBadge(prevNeedle);
        setShowSleeveBadge(prevSleeve);
        const data = await res.json().catch(() => null);
        setBadgeStatusMessage(data?.error || "Failed to update medal preference.");
      }
    } catch {
      setShowNeedleBadge(prevNeedle);
      setShowSleeveBadge(prevSleeve);
      setBadgeStatusMessage("Failed to update medal preference.");
    } finally {
      setSavingBadgeKey(null);
    }
  };

  const handleUnmute = async (targetId: string) => {
    try {
      const res = await fetch(`/api/v1/users/${targetId}/mute`, {
        method: "DELETE",
      });
      if (res.ok) {
        setMutedUsers((prev) => prev.filter((u) => u.id !== targetId));
      }
    } catch (err) {
      console.error("Failed to unmute user:", err);
    }
  };

  const handleUnblock = async (targetId: string) => {
    try {
      const res = await fetch(`/api/v1/users/${targetId}/block`, {
        method: "DELETE",
      });
      if (res.ok) {
        setBlockedUsers((prev) => prev.filter((u) => u.id !== targetId));
      }
    } catch (err) {
      console.error("Failed to unblock user:", err);
    }
  };

  const handleDeleteAccount = async () => {
    const confirmed = confirm(
      "Are you sure you want to permanently delete your account? All your Top 5 lists, posts, replies, and ratings will be permanently removed."
    );
    if (!confirmed) return;

    setDeletingAccount(true);
    try {
      const res = await fetch("/api/v1/users/profile", {
        method: "DELETE",
      });
      if (res.ok) {
        router.push("/");
        router.refresh();
      }
    } catch (err) {
      console.error("Failed to delete account:", err);
      setDeletingAccount(false);
    }
  };

  const saveLabel = saving ? "Saving..." : "Save settings";

  return (
    <div className="site-frame text-secondary">
      <div className="site-layout">
        <div
          className="app transition-colors duration-700"
          style={{ backgroundColor: activePalette.accent }}
        >
          <div className="route-surface">
            {/* Editorial Fixed Header (matching Home, Profile & Feed) */}
            <header className="header">
              <div className="layout-fixed layout-grid relative w-full z-30 mt-[4vw] sm:mt-[2vw] pointer-events-auto select-none">
                {/* Brand Wordmark */}
                <div className="mediumText col-span-3 flex justify-start items-center">
                  <Link href="/feed" className="nav-btn cursor-pointer text-left nav-blend">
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
                    <Link href="/games" className="nav-btn cursor-pointer">
                      Games
                    </Link>
                  </span>
                </div>

                {/* Right Actions: User Profile Badge */}
                <div className="col-span-4 flex justify-end items-center gap-[2vw] sm:gap-[1vw]">
                  <LogoutButton className="nav-blend opacity-70 hover:opacity-100 text-[3.2vw] sm:text-[0.85vw] font-medium transition-opacity cursor-pointer" />
                  <Link
                    href={`/@${user.username}`}
                    className="w-[8vw] h-[8vw] sm:w-[2.2vw] sm:h-[2.2vw] rounded-full overflow-hidden border border-current/25 hover:border-current transition-all drop-shadow flex items-center justify-center shrink-0 group"
                    title={`@${user.username}`}
                  >
                    <UserAvatar
                      avatarUrl={avatarUrl}
                      displayName={displayName || user.displayName || user.username}
                      themeKey={activePalette.key}
                      textClassName="text-[3.2vw] sm:text-[0.8vw] font-bold leading-none"
                    />
                  </Link>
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
                  id="settings-top"
                  data-nav-color="secondary"
                  className="w-full min-h-lvh pt-[22vw] sm:pt-[9vw] pb-[10vw] sm:pb-[6vw]"
                >
                  <div className="layout-grid">
                    {/* Centered Settings Column */}
                    <div className="col-span-full sm:col-start-3 sm:col-span-8">
                      {/* Back Navigation */}
                      <div className="mb-[2.5vw] sm:mb-[1.2vw]">
                        <button
                          type="button"
                          onClick={() => router.back()}
                          className="inline-flex items-center gap-[1.2vw] sm:gap-[0.45vw] extraSmallText text-secondary/60 hover:text-secondary bg-primary hover:bg-secondary/[0.04] border border-secondary/15 hover:border-secondary/35 rounded-[0.3vw] px-[2.4vw] py-[1vw] sm:px-[0.85vw] sm:py-[0.35vw] drop-shadow-soft transition-all cursor-pointer group"
                        >
                          <span className="transition-transform group-hover:-translate-x-0.5">
                            ←
                          </span>
                          <span>back</span>
                        </button>
                      </div>

                      {/* Hero / Title Section */}
                      <div className="flex flex-col gap-[1.5vw] sm:gap-[0.7vw] pb-[3.5vw] sm:pb-[1.8vw] mb-[4vw] sm:mb-[2.5vw] border-b border-secondary/15">
                        <div className="flex items-center gap-[2vw] sm:gap-[1vw]">
                          <div className="drop-shadow rounded-[0.25vw]">
                            <div
                              className="sm:w-[1.8vw] sm:h-[1.8vw] w-[5vw] h-[5vw] sm:rounded-[0.2vw] rounded-[0.5vw] transition-colors duration-500"
                              style={{ backgroundColor: activePalette.accent }}
                            />
                          </div>
                          <h1 className="largeText lowercase">settings</h1>
                        </div>
                        <p className="smallText text-secondary/60">
                          account preferences, curated theme & privacy moderation
                        </p>
                      </div>

                      {/* 1. Profile & Theme Section */}
                      <section className="bg-primary border border-secondary/15 rounded-[0.5vw] drop-shadow-soft p-[3.5vw] sm:p-[2vw] mb-[3vw] sm:mb-[2vw]">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-[1vw] pb-[2.5vw] sm:pb-[1.2vw] mb-[3vw] sm:mb-[1.5vw] border-b border-secondary/10">
                          <h2 className="mediumText lowercase">profile & palette</h2>
                          <span className="extraSmallText text-secondary/50">
                            @{user.username} • {user.email}
                          </span>
                        </div>

                        <form
                          onSubmit={handleSaveProfile}
                          className="space-y-[3vw] sm:space-y-[1.4vw]"
                        >
                          <div>
                            <label className="block extraSmallTextBold text-secondary/70 lowercase mb-[1vw] sm:mb-[0.4vw]">
                              display name
                            </label>
                            <input
                              type="text"
                              value={displayName}
                              maxLength={60}
                              onChange={(e) => setDisplayName(e.target.value)}
                              className="w-full bg-secondary/[0.04] border border-secondary/20 rounded-[0.35vw] px-[2.5vw] py-[1.8vw] sm:px-[1vw] sm:py-[0.65vw] smallText text-secondary focus:outline-none focus:border-secondary transition-colors"
                            />
                          </div>

                          <div>
                            <div className="flex items-center justify-between mb-[1vw] sm:mb-[0.4vw]">
                              <label className="block extraSmallTextBold text-secondary/70 lowercase">
                                bio
                              </label>
                              <span className="detailText text-secondary/40">
                                {bio.length}/250
                              </span>
                            </div>
                            <textarea
                              rows={3}
                              value={bio}
                              maxLength={250}
                              onChange={(e) => setBio(e.target.value)}
                              placeholder="Share a note about your record collection or favorite genres..."
                              className="w-full bg-secondary/[0.04] border border-secondary/20 rounded-[0.35vw] px-[2.5vw] py-[1.8vw] sm:px-[1vw] sm:py-[0.65vw] smallText text-secondary placeholder:text-secondary/35 focus:outline-none focus:border-secondary transition-colors resize-none"
                            />
                          </div>

                          <div>
                            <label className="block extraSmallTextBold text-secondary/70 lowercase mb-[1.5vw] sm:mb-[0.6vw]">
                              profile photo
                            </label>
                            <div className="flex flex-wrap items-center gap-[3vw] sm:gap-[1.2vw] p-[2.5vw] sm:p-[1vw] rounded-[0.4vw] border border-secondary/15 bg-secondary/[0.02]">
                              <div className="aspect-square rounded-[0.4vw] w-[14vw] sm:w-[4.5vw] drop-shadow-soft overflow-hidden flex items-center justify-center flex-shrink-0">
                                <UserAvatar
                                  avatarUrl={avatarUrl}
                                  displayName={displayName || user.displayName || user.username}
                                  themeKey={activePalette.key}
                                  textClassName="smallText font-medium select-none"
                                />
                              </div>

                              <input
                                ref={fileInputRef}
                                type="file"
                                accept="image/png,image/jpeg,image/webp,image/gif"
                                onChange={handleAvatarFileChange}
                                className="hidden"
                              />

                              <div className="flex flex-col gap-[1vw] sm:gap-[0.4vw]">
                                <div className="flex flex-wrap items-center gap-[2vw] sm:gap-[0.8vw]">
                                  <div className="drop-shadow rounded-[1vw] sm:rounded-[0.25vw]">
                                    <button
                                      type="button"
                                      disabled={uploadingAvatar || removingAvatar}
                                      onClick={() => fileInputRef.current?.click()}
                                      className="main-btn smallText text-secondary disabled:opacity-50 cursor-pointer transition-colors duration-500"
                                      style={{ backgroundColor: activePalette.accent }}
                                    >
                                      <span className="main-btn__icon" aria-hidden="true" />
                                      <span className="main-btn__label">
                                        <span className="main-btn__clip">
                                          <span className="main-btn__from">
                                            {uploadingAvatar
                                              ? "Uploading..."
                                              : avatarUrl
                                                ? "Change photo"
                                                : "Upload image"}
                                          </span>
                                          <span className="main-btn__to" aria-hidden="true">
                                            {uploadingAvatar
                                              ? "Uploading..."
                                              : avatarUrl
                                                ? "Change photo"
                                                : "Upload image"}
                                          </span>
                                        </span>
                                      </span>
                                    </button>
                                  </div>

                                  {avatarUrl && (
                                    <button
                                      type="button"
                                      disabled={removingAvatar || uploadingAvatar}
                                      onClick={handleRemoveAvatar}
                                      className="extraSmallText text-red-600/80 hover:text-red-600 underline transition-colors cursor-pointer disabled:opacity-50"
                                    >
                                      {removingAvatar ? "Removing..." : "Remove photo"}
                                    </button>
                                  )}
                                </div>

                                <span className="detailText text-secondary/45">
                                  PNG, JPG, WEBP or GIF • Max 5MB
                                </span>
                              </div>
                            </div>
                          </div>

                          <div className="pt-[1vw] sm:pt-[0.4vw]">
                            <label className="block extraSmallTextBold text-secondary/70 lowercase mb-[1.5vw] sm:mb-[0.6vw]">
                              curated profile color palette
                            </label>
                            <div className="flex items-center justify-between p-[2.5vw] sm:p-[1vw] rounded-[0.4vw] border border-secondary/15 bg-secondary/[0.02]">
                              <div className="flex items-center gap-[1.5vw] sm:gap-[0.6vw]">
                                <span
                                  className="w-[3.5vw] h-[3.5vw] sm:w-[1vw] sm:h-[1vw] rounded-[0.2vw] drop-shadow transition-colors duration-500"
                                  style={{ backgroundColor: activePalette.accent }}
                                />
                                <span className="extraSmallText text-secondary/70">
                                  Active theme:{" "}
                                  <strong className="text-secondary font-medium">
                                    {activePalette.label}
                                  </strong>
                                </span>
                              </div>
                              <PaletteSelector
                                selectedTheme={themeKey}
                                onSelect={(key) => setThemeKey(key)}
                                isEmailVerified={Boolean(user.emailVerifiedAt)}
                                onLockedClick={(label) => {
                                  setStatusMessage(
                                    `The "${label}" palette is exclusive to members with a verified email.`
                                  );
                                }}
                              />
                            </div>
                          </div>

                          {statusMessage && (
                            <div className="p-[2vw] sm:p-[0.8vw] rounded-[0.35vw] border border-secondary/15 bg-secondary/[0.04] extraSmallText text-secondary">
                              {statusMessage}
                            </div>
                          )}

                          <div className="pt-[1.5vw] sm:pt-[0.6vw] flex justify-end">
                            <div className="drop-shadow rounded-[1vw] sm:rounded-[0.25vw]">
                              <button
                                type="submit"
                                disabled={saving}
                                className="main-btn smallText text-secondary disabled:opacity-50 cursor-pointer transition-colors duration-500"
                                style={{ backgroundColor: activePalette.accent }}
                              >
                                <span className="main-btn__icon" aria-hidden="true" />
                                <span className="main-btn__label">
                                  <span className="main-btn__clip">
                                    <span className="main-btn__from">{saveLabel}</span>
                                    <span className="main-btn__to" aria-hidden="true">
                                      {saveLabel}
                                    </span>
                                  </span>
                                </span>
                              </button>
                            </div>
                          </div>
                        </form>
                      </section>

                      {/* 2. Daily Game Medals Section */}
                      <section className="bg-primary border border-secondary/15 rounded-[0.5vw] drop-shadow-soft p-[3.5vw] sm:p-[2vw] mb-[3vw] sm:mb-[2vw]">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-[1.5vw] sm:gap-[1vw] pb-[2.5vw] sm:pb-[1.2vw] mb-[3vw] sm:mb-[1.5vw] border-b border-secondary/10">
                          <div>
                            <h2 className="mediumText lowercase mb-[0.5vw] sm:mb-[0.25vw]">
                              daily game medals
                            </h2>
                            <p className="extraSmallText text-secondary/50">
                              choose which unlocked streak medals appear next to your name across musi5t.
                            </p>
                          </div>
                          <Link
                            href="/games"
                            className="extraSmallText text-secondary hover:opacity-75 underline underline-offset-4 transition-opacity w-fit shrink-0"
                          >
                            Play daily games →
                          </Link>
                        </div>

                        {/* Live Inline Preview */}
                        <div className="p-[3vw] sm:p-[1.2vw] rounded-[0.4vw] border border-secondary/15 bg-secondary/[0.025] mb-[3vw] sm:mb-[1.5vw] space-y-2">
                          <span className="block detailText text-secondary/45 uppercase tracking-wider">
                            live name preview
                          </span>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="smallText font-medium text-secondary">
                              {displayName.trim() || user.displayName || user.username}
                            </span>
                            <StreakBadges
                              needleTier={showNeedleBadge ? gameStats.needle.highestTier : 0}
                              sleeveTier={showSleeveBadge ? gameStats.sleeve.highestTier : 0}
                              size="md"
                            />
                            <span className="extraSmallText text-secondary/45">
                              @{user.username}
                            </span>
                          </div>
                          {gameStats.needle.highestTier < 7 && gameStats.sleeve.highestTier < 7 ? (
                            <p className="detailText text-secondary/50 pt-0.5">
                              Reach a 7-day streak in needle or sleeve to unlock your first medal.
                            </p>
                          ) : (showNeedleBadge ? gameStats.needle.highestTier : 0) < 7 &&
                            (showSleeveBadge ? gameStats.sleeve.highestTier : 0) < 7 ? (
                            <p className="detailText text-secondary/50 pt-0.5">
                              Unlocked medals are currently hidden next to your name.
                            </p>
                          ) : null}
                        </div>

                        {/* Toggle Switches */}
                        <div className="divide-y divide-secondary/10 border border-secondary/15 rounded-[0.4vw] bg-primary">
                          {/* Needle Toggle */}
                          <div className="p-[3vw] sm:p-[1.2vw] flex items-center justify-between gap-4">
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="smallText font-medium text-secondary">
                                  Show needle medal next to name
                                </span>
                                {gameStats.needle.highestTier >= 7 && (
                                  <StreakBadges
                                    needleTier={gameStats.needle.highestTier}
                                    size="sm"
                                  />
                                )}
                              </div>
                              <p className="detailText text-secondary/55 tracking-normal">
                                {gameStats.needle.highestTier >= 7
                                  ? `${gameStats.needle.highestTier}d streak unlocked · current streak: ${gameStats.needle.currentStreak}d`
                                  : `Locked · ${gameStats.needle.currentStreak}/7 days`}
                              </p>
                            </div>
                            <button
                              type="button"
                              role="switch"
                              aria-checked={showNeedleBadge}
                              aria-label="Show needle medal next to name"
                              disabled={savingBadgeKey !== null}
                              onClick={() => void handleToggleBadgePref("needle")}
                              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors cursor-pointer disabled:opacity-50 ${
                                showNeedleBadge
                                  ? "bg-secondary border-secondary"
                                  : "bg-secondary/15 border-secondary/20"
                              }`}
                            >
                              <span
                                className={`inline-block h-4 w-4 rounded-full bg-primary transition-transform ${
                                  showNeedleBadge ? "translate-x-5.5" : "translate-x-1"
                                }`}
                              />
                            </button>
                          </div>

                          {/* Sleeve Toggle */}
                          <div className="p-[3vw] sm:p-[1.2vw] flex items-center justify-between gap-4">
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="smallText font-medium text-secondary">
                                  Show sleeve medal next to name
                                </span>
                                {gameStats.sleeve.highestTier >= 7 && (
                                  <StreakBadges
                                    sleeveTier={gameStats.sleeve.highestTier}
                                    size="sm"
                                  />
                                )}
                              </div>
                              <p className="detailText text-secondary/55 tracking-normal">
                                {gameStats.sleeve.highestTier >= 7
                                  ? `${gameStats.sleeve.highestTier}d streak unlocked · current streak: ${gameStats.sleeve.currentStreak}d`
                                  : `Locked · ${gameStats.sleeve.currentStreak}/7 days`}
                              </p>
                            </div>
                            <button
                              type="button"
                              role="switch"
                              aria-checked={showSleeveBadge}
                              aria-label="Show sleeve medal next to name"
                              disabled={savingBadgeKey !== null}
                              onClick={() => void handleToggleBadgePref("sleeve")}
                              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors cursor-pointer disabled:opacity-50 ${
                                showSleeveBadge
                                  ? "bg-secondary border-secondary"
                                  : "bg-secondary/15 border-secondary/20"
                              }`}
                            >
                              <span
                                className={`inline-block h-4 w-4 rounded-full bg-primary transition-transform ${
                                  showSleeveBadge ? "translate-x-5.5" : "translate-x-1"
                                }`}
                              />
                            </button>
                          </div>
                        </div>

                        {badgeStatusMessage && (
                          <p className="mt-3 detailText text-red-600">{badgeStatusMessage}</p>
                        )}
                      </section>

                      {/* 3. Muted Listeners Section */}
                      <section className="bg-primary border border-secondary/15 rounded-[0.5vw] drop-shadow-soft p-[3.5vw] sm:p-[2vw] mb-[3vw] sm:mb-[2vw]">
                        <div className="mb-[2.5vw] sm:mb-[1.2vw]">
                          <h2 className="mediumText lowercase mb-[0.5vw] sm:mb-[0.25vw]">
                            muted listeners
                          </h2>
                          <p className="extraSmallText text-secondary/50">
                            posts and replies from muted listeners are hidden from your feeds.
                          </p>
                        </div>

                        {mutedUsers.length === 0 ? (
                          <div className="p-[3vw] sm:p-[1.2vw] rounded-[0.4vw] border border-secondary/10 bg-secondary/[0.02] extraSmallText text-secondary/45">
                            You have not muted any listeners.
                          </div>
                        ) : (
                          <div className="divide-y divide-secondary/10 border border-secondary/15 rounded-[0.4vw] overflow-hidden bg-primary">
                            {mutedUsers.map((m) => (
                              <div
                                key={m.id}
                                className="p-[2.5vw] sm:p-[1vw] flex items-center justify-between hover:bg-secondary/[0.02] transition-colors"
                              >
                                <Link
                                  href={`/@${m.username}`}
                                  className="flex items-center gap-[1.5vw] sm:gap-[0.6vw] group"
                                >
                                  <span className="smallText font-medium text-secondary group-hover:underline">
                                    {m.displayName}
                                  </span>
                                  <span className="extraSmallText text-secondary/50">
                                    @{m.username}
                                  </span>
                                </Link>
                                <button
                                  type="button"
                                  onClick={() => handleUnmute(m.id)}
                                  className="px-[2.5vw] py-[0.8vw] sm:px-[0.9vw] sm:py-[0.35vw] rounded-[0.3vw] extraSmallText text-secondary border border-secondary/20 hover:border-secondary hover:bg-secondary/5 transition-colors cursor-pointer"
                                >
                                  Unmute
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </section>

                      {/* 3. Blocked Listeners Section */}
                      <section className="bg-primary border border-secondary/15 rounded-[0.5vw] drop-shadow-soft p-[3.5vw] sm:p-[2vw] mb-[3vw] sm:mb-[2vw]">
                        <div className="mb-[2.5vw] sm:mb-[1.2vw]">
                          <h2 className="mediumText lowercase mb-[0.5vw] sm:mb-[0.25vw]">
                            blocked listeners
                          </h2>
                          <p className="extraSmallText text-secondary/50">
                            blocked listeners cannot view your profile, follow you, or interact with your posts.
                          </p>
                        </div>

                        {blockedUsers.length === 0 ? (
                          <div className="p-[3vw] sm:p-[1.2vw] rounded-[0.4vw] border border-secondary/10 bg-secondary/[0.02] extraSmallText text-secondary/45">
                            You have not blocked any listeners.
                          </div>
                        ) : (
                          <div className="divide-y divide-secondary/10 border border-secondary/15 rounded-[0.4vw] overflow-hidden bg-primary">
                            {blockedUsers.map((b) => (
                              <div
                                key={b.id}
                                className="p-[2.5vw] sm:p-[1vw] flex items-center justify-between hover:bg-secondary/[0.02] transition-colors"
                              >
                                <Link
                                  href={`/@${b.username}`}
                                  className="flex items-center gap-[1.5vw] sm:gap-[0.6vw] group"
                                >
                                  <span className="smallText font-medium text-secondary group-hover:underline">
                                    {b.displayName}
                                  </span>
                                  <span className="extraSmallText text-secondary/50">
                                    @{b.username}
                                  </span>
                                </Link>
                                <button
                                  type="button"
                                  onClick={() => handleUnblock(b.id)}
                                  className="px-[2.5vw] py-[0.8vw] sm:px-[0.9vw] sm:py-[0.35vw] rounded-[0.3vw] extraSmallText text-secondary border border-secondary/20 hover:border-secondary hover:bg-secondary/5 transition-colors cursor-pointer"
                                >
                                  Unblock
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </section>

                      {/* 4. Danger Zone */}
                      <section className="bg-primary border border-red-600/30 rounded-[0.5vw] drop-shadow-soft p-[3.5vw] sm:p-[2vw] mb-[3vw] sm:mb-[2vw]">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-[3vw] sm:gap-[1.5vw]">
                          <div>
                            <h2 className="mediumText lowercase text-red-600 mb-[0.5vw] sm:mb-[0.25vw]">
                              danger zone
                            </h2>
                            <p className="extraSmallText text-secondary/60">
                              permanently delete your account and all associated data.
                            </p>
                          </div>

                          <button
                            type="button"
                            disabled={deletingAccount}
                            onClick={handleDeleteAccount}
                            className="px-[3vw] py-[1.5vw] sm:px-[1.2vw] sm:py-[0.55vw] rounded-[0.3vw] smallText text-primary bg-red-600 hover:bg-red-700 disabled:opacity-50 transition-colors cursor-pointer drop-shadow w-fit flex-shrink-0"
                          >
                            {deletingAccount ? "Deleting..." : "Delete account"}
                          </button>
                        </div>
                      </section>
                    </div>
                  </div>
                </section>

                {/* Editorial Dark Footer (matching Home, Profile & Feed) */}
                <footer
                  data-nav-color="primary"
                  className="bg-secondary text-primary layout-grid py-[6vw] px-[var(--margin)] mt-[8vw] border-t border-primary/10 select-none"
                >
                  {/* Platform Links */}
                  <div className="col-span-full sm:col-span-4 flex flex-col gap-[1.5vw] mb-[8vw] sm:mb-0">
                    <span className="extraSmallText text-primary/40 font-mono">
                      listener archive
                    </span>
                    <div className="flex flex-col gap-[0.5vw]">
                      <Link
                        href="/feed"
                        className="footer-link-clip w-fit mediumText hover:text-yellow transition-colors duration-300"
                      >
                        community feed
                      </Link>
                      <Link
                        href={`/@${user.username}`}
                        className="footer-link-clip w-fit mediumText hover:text-yellow transition-colors duration-300"
                      >
                        @{user.username}
                      </Link>
                    </div>
                  </div>

                  {/* Back to top button */}
                  <div className="col-span-full sm:col-span-4 flex items-center justify-center mb-[8vw] sm:mb-0">
                    <button
                      type="button"
                      onClick={() => scrollTo("#settings-top")}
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

                  {/* Copyright & Legal */}
                  <div className="col-span-full sm:col-span-4 flex flex-col sm:items-end justify-between gap-[1vw]">
                    <span className="detailText text-primary/40">
                      © 2026 musi5t. The album-centric social network.
                    </span>
                    <div className="flex gap-[1vw] detailText text-primary/50">
                      <Link href="/" className="hover:text-primary transition-colors">
                        overview
                      </Link>
                      <span>,</span>
                      <Link href="/feed" className="hover:text-primary transition-colors">
                        discussions
                      </Link>
                      <span>,</span>
                      <span className="opacity-40">@{user.username}</span>
                    </div>
                  </div>
                </footer>
              </div>
            </main>
          </div>
        </div>
      </div>
    </div>
  );
}
