/**
 * Bounded edit-distance helpers used for typo-tolerant search. Kept separate
 * from transliteration so they stay small and easy to test.
 */

/** Maximum edits allowed for a token of the given length. */
export function maxSearchEditDistance(length: number) {
  if (length < 4) return 0;
  if (length < 8) return 1;
  return 2;
}

/**
 * Returns whether the optimal-string-alignment edit distance (insertions,
 * deletions, substitutions, adjacent transpositions) is at most `limit`.
 */
export function editDistanceWithin(left: string, right: string, limit: number) {
  if (left === right) return true;
  if (limit <= 0) return false;

  const a = Array.from(left);
  const b = Array.from(right);
  if (Math.abs(a.length - b.length) > limit) return false;
  const rows = a.length;
  const columns = b.length;
  if (rows === 0) return columns <= limit;
  if (columns === 0) return rows <= limit;

  let beforePrevious: number[] = [];
  let previous = Array.from({ length: columns + 1 }, (_, index) => index);

  for (let i = 1; i <= rows; i++) {
    const current = new Array<number>(columns + 1);
    current[0] = i;
    for (let j = 1; j <= columns; j++) {
      const substitution = a[i - 1] === b[j - 1] ? 0 : 1;
      let value = Math.min(
        previous[j] + 1,
        current[j - 1] + 1,
        previous[j - 1] + substitution,
      );
      if (
        i > 1 &&
        j > 1 &&
        a[i - 1] === b[j - 2] &&
        a[i - 2] === b[j - 1]
      ) {
        value = Math.min(value, beforePrevious[j - 2] + 1);
      }
      current[j] = value;
    }
    beforePrevious = previous;
    previous = current;
  }

  return previous[columns] <= limit;
}
