import type { GameType } from "./types";

const DASH_SUFFIX_PATTERN =
  /\s+-\s+(?:remaster(?:ed)?|deluxe|super deluxe|expanded|special edition|anniversary|bonus|collector|single|ep|album version|single version|radio edit|explicit|clean|mono|stereo|live|version|reissue|edition|feat\.?|ft\.?).*$/i;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stripLeadingThe(normalized: string): string {
  const stripped = normalized.replace(/^the\s+/, "");
  return stripped.length > 0 ? stripped : normalized;
}

function hasWholePhrase(haystack: string, needle: string): boolean {
  if (!needle) return false;
  const pattern = new RegExp(`(?:^|\\s)${escapeRegExp(needle)}(?:$|\\s)`);
  return pattern.test(haystack);
}

/**
 * Normalizes a song/album title or artist string for resilient equality matching:
 * strips parenthetical/bracketed suffixes, trailing edition/remaster tags,
 * diacritics, punctuation, and redundant whitespace.
 */
export function normalizeForMatch(str: string): string {
  let cleaned = str.trim();

  // Strip parenthetical and bracketed suffixes when the remaining title is non-empty
  const withoutBrackets = cleaned.replace(/\s*[\(\[][^\)\]]*[\)\]]/g, " ").trim();
  if (withoutBrackets.length > 0) {
    cleaned = withoutBrackets;
  }

  // Strip trailing "- Remastered ...", "- Single", "- Deluxe Edition", etc.
  cleaned = cleaned.replace(DASH_SUFFIX_PATTERN, "").trim();

  return cleaned
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function titlesMatch(guessTitleNorm: string, targetTitleNorm: string): boolean {
  if (!guessTitleNorm || !targetTitleNorm) return false;
  if (guessTitleNorm === targetTitleNorm) return true;
  return stripLeadingThe(guessTitleNorm) === stripLeadingThe(targetTitleNorm);
}

function artistsMatch(partNorm: string, targetArtistNorm: string): boolean {
  if (!partNorm || !targetArtistNorm) return false;
  if (partNorm === targetArtistNorm) return true;

  const partCore = stripLeadingThe(partNorm);
  const targetCore = stripLeadingThe(targetArtistNorm);
  if (partCore === targetCore) return true;

  if (partCore.length >= 3 && targetCore.length >= 3) {
    return partCore.includes(targetCore) || targetCore.includes(partCore);
  }

  return false;
}

/**
 * Evaluates whether a player's guess matches the daily target.
 * Supports autocomplete selections (title + artist) as well as free-text entries
 * like "Artist - Title", "Title - Artist", "Title by Artist", or "Artist Title".
 */
export function isGuessCorrect(
  gameType: GameType,
  guessTitle: string,
  guessArtist: string | undefined,
  targetTitle: string,
  targetArtist: string
): boolean {
  void gameType;

  const targetTitleNorm = normalizeForMatch(targetTitle);
  const targetArtistNorm = normalizeForMatch(targetArtist);
  const guessTitleNorm = normalizeForMatch(guessTitle);

  if (!targetTitleNorm || !guessTitleNorm) {
    return false;
  }

  // 1. Direct normalized title match (including leading "The " tolerance)
  if (titlesMatch(guessTitleNorm, targetTitleNorm)) {
    return true;
  }

  // 2. If the user typed free text with a single separator like "Artist - Title" or "Title by Artist"
  const rawGuess = guessTitle.trim();
  const rawSeparatorParts = rawGuess.split(/\s+(?:-|–|—|\||by)\s+/i);

  if (rawSeparatorParts.length === 2) {
    const partA = normalizeForMatch(rawSeparatorParts[0]);
    const partB = normalizeForMatch(rawSeparatorParts[1]);

    if (partA && partB) {
      const aTitleBArtist =
        titlesMatch(partA, targetTitleNorm) && artistsMatch(partB, targetArtistNorm);
      const bTitleAArtist =
        titlesMatch(partB, targetTitleNorm) && artistsMatch(partA, targetArtistNorm);

      if (aTitleBArtist || bTitleAArtist) {
        return true;
      }
    }
  }

  // 3. Free-text combined string (e.g. "Pink Floyd Dark Side of the Moon") with strict length cap
  const combinedNorm = guessArtist
    ? normalizeForMatch(`${guessArtist} ${guessTitle}`)
    : guessTitleNorm;

  const titleCore = stripLeadingThe(targetTitleNorm);
  const artistCore = stripLeadingThe(targetArtistNorm);
  const maxAllowedLength = titleCore.length + artistCore.length + 12;

  if (
    titleCore.length > 0 &&
    artistCore.length > 0 &&
    combinedNorm.length <= maxAllowedLength &&
    hasWholePhrase(combinedNorm, titleCore) &&
    hasWholePhrase(combinedNorm, artistCore)
  ) {
    return true;
  }

  return false;
}
