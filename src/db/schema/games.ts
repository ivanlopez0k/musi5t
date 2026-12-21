import {
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./users";
import { albums } from "./albums";
import { songs } from "./songs";
import type { GameGuess } from "../../lib/games/types";

export const dailyChallenges = pgTable(
  "daily_challenges",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    challengeDate: text("challenge_date").notNull(),
    gameType: text("game_type").notNull(),
    challengeNumber: integer("challenge_number").notNull(),
    targetTitle: text("target_title").notNull(),
    targetArtist: text("target_artist").notNull(),
    albumId: uuid("album_id").references(() => albums.id, { onDelete: "set null" }),
    songId: uuid("song_id").references(() => songs.id, { onDelete: "set null" }),
    coverUrl: text("cover_url"),
    previewQuery: text("preview_query"),
    releaseYear: integer("release_year"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("daily_challenges_date_type_idx").on(
      table.challengeDate,
      table.gameType
    ),
  ]
);

export const gameAttempts = pgTable(
  "game_attempts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    challengeId: uuid("challenge_id")
      .notNull()
      .references(() => dailyChallenges.id, { onDelete: "cascade" }),
    gameType: text("game_type").notNull(),
    challengeDate: text("challenge_date").notNull(),
    guesses: jsonb("guesses").$type<GameGuess[]>().notNull().default([]),
    status: text("status").notNull().default("in_progress"),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("game_attempts_user_challenge_idx").on(
      table.userId,
      table.challengeId
    ),
    index("idx_game_attempts_user_date").on(table.userId, table.challengeDate),
  ]
);

export const userGameStats = pgTable(
  "user_game_stats",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    gameType: text("game_type").notNull(),
    currentStreak: integer("current_streak").notNull().default(0),
    bestStreak: integer("best_streak").notNull().default(0),
    totalPlayed: integer("total_played").notNull().default(0),
    totalWon: integer("total_won").notNull().default(0),
    lastWonDate: text("last_won_date"),
    highestTier: integer("highest_tier").notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("user_game_stats_user_type_idx").on(
      table.userId,
      table.gameType
    ),
  ]
);
