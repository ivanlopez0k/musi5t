import React from "react";
import { normalizeStreakTier, type StreakTier } from "@/lib/games/types";

export type UnlockedStreakTier = Exclude<StreakTier, 0>;

export interface StreakTierMeta {
  tier: UnlockedStreakTier;
  name: string;
  label: string;
  title: string;
  className: string;
}

export const NEEDLE_TIER_META: Record<UnlockedStreakTier, StreakTierMeta> = {
  7: {
    tier: 7,
    name: "Amber",
    label: "7d",
    title: "needle · 7-day streak medal",
    className: "bg-[#F59E0B] text-[#11110F]",
  },
  15: {
    tier: 15,
    name: "Coral",
    label: "15d",
    title: "needle · 15-day streak medal",
    className: "bg-[#F97316] text-white",
  },
  30: {
    tier: 30,
    name: "Crimson",
    label: "30d",
    title: "needle · 30-day streak medal",
    className: "bg-[#E11D48] text-white",
  },
  90: {
    tier: 90,
    name: "Royal Violet",
    label: "90d",
    title: "needle · 90-day legend medal",
    className: "bg-[#7C3AED] text-white",
  },
};

export const SLEEVE_TIER_META: Record<UnlockedStreakTier, StreakTierMeta> = {
  7: {
    tier: 7,
    name: "Emerald",
    label: "7d",
    title: "sleeve · 7-day streak medal",
    className: "bg-[#10B981] text-[#11110F]",
  },
  15: {
    tier: 15,
    name: "Cyan",
    label: "15d",
    title: "sleeve · 15-day streak medal",
    className: "bg-[#06B6D4] text-[#11110F]",
  },
  30: {
    tier: 30,
    name: "Cobalt",
    label: "30d",
    title: "sleeve · 30-day streak medal",
    className: "bg-[#2563EB] text-white",
  },
  90: {
    tier: 90,
    name: "Obsidian Gold",
    label: "90d",
    title: "sleeve · 90-day legend medal",
    className: "bg-[#11110F] text-[#FFD83D] ring-1 ring-[#FFD83D]/70",
  },
};

export function NeedleBadgeIcon({ className = "w-2.5 h-2.5" }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="8" cy="8" r="6" />
      <circle cx="8" cy="8" r="1.75" fill="currentColor" stroke="none" />
      <path d="M11.6 4.4L9.2 6.8" />
    </svg>
  );
}

export function SleeveBadgeIcon({ className = "w-2.5 h-2.5" }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="2.25" y="2.25" width="11.5" height="11.5" rx="1.5" />
      <circle cx="8" cy="8" r="2.75" />
    </svg>
  );
}

interface StreakBadgesProps {
  needleTier?: StreakTier | number | null;
  sleeveTier?: StreakTier | number | null;
  size?: "sm" | "md";
  className?: string;
}

export function StreakBadges({
  needleTier,
  sleeveTier,
  size = "sm",
  className = "",
}: StreakBadgesProps) {
  const normalizedNeedle = normalizeStreakTier(needleTier);
  const normalizedSleeve = normalizeStreakTier(sleeveTier);

  const needleMeta = normalizedNeedle >= 7 ? NEEDLE_TIER_META[normalizedNeedle as UnlockedStreakTier] : null;
  const sleeveMeta = normalizedSleeve >= 7 ? SLEEVE_TIER_META[normalizedSleeve as UnlockedStreakTier] : null;

  if (!needleMeta && !sleeveMeta) {
    return null;
  }

  const chipPadding =
    size === "md"
      ? "px-2 py-0.5 text-[11px] sm:text-[12px] gap-1 rounded-[4px]"
      : "px-1.5 py-[2px] text-[10px] sm:text-[11px] gap-1 rounded-[3px]";

  const iconClass = size === "md" ? "w-3 h-3 shrink-0" : "w-2.5 h-2.5 shrink-0";

  return (
    <span
      className={`inline-flex items-center gap-1 align-middle shrink-0 select-none ${className}`}
    >
      {needleMeta && (
        <span
          title={needleMeta.title}
          aria-label={needleMeta.title}
          className={`inline-flex items-center font-medium leading-none tracking-normal whitespace-nowrap ${chipPadding} ${needleMeta.className}`}
        >
          <NeedleBadgeIcon className={iconClass} />
          <span>{needleMeta.label}</span>
        </span>
      )}
      {sleeveMeta && (
        <span
          title={sleeveMeta.title}
          aria-label={sleeveMeta.title}
          className={`inline-flex items-center font-medium leading-none tracking-normal whitespace-nowrap ${chipPadding} ${sleeveMeta.className}`}
        >
          <SleeveBadgeIcon className={iconClass} />
          <span>{sleeveMeta.label}</span>
        </span>
      )}
    </span>
  );
}
