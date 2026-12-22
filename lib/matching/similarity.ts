/**
 * Lightweight, deterministic TypeScript string similarity functions.
 * IMPORTANT: Outputs are HEURISTIC similarity scores in [0, 1],
 * NOT statistically calibrated match probabilities.
 */

export function jaroSimilarity(a: string, b: string): number {
  const s1 = a.trim().toLowerCase();
  const s2 = b.trim().toLowerCase();
  if (s1 === s2) return 1;
  if (s1.length === 0 || s2.length === 0) return 0;

  const matchDistance = Math.max(
    0,
    Math.floor(Math.max(s1.length, s2.length) / 2) - 1
  );

  const s1Matches = new Array<boolean>(s1.length).fill(false);
  const s2Matches = new Array<boolean>(s2.length).fill(false);

  let matches = 0;
  for (let i = 0; i < s1.length; i++) {
    const start = Math.max(0, i - matchDistance);
    const end = Math.min(i + matchDistance + 1, s2.length);
    for (let j = start; j < end; j++) {
      if (s2Matches[j] || s1[i] !== s2[j]) continue;
      s1Matches[i] = true;
      s2Matches[j] = true;
      matches++;
      break;
    }
  }

  if (matches === 0) return 0;

  let transpositions = 0;
  let k = 0;
  for (let i = 0; i < s1.length; i++) {
    if (!s1Matches[i]) continue;
    while (!s2Matches[k]) k++;
    if (s1[i] !== s2[k]) transpositions++;
    k++;
  }

  return (
    (matches / s1.length +
      matches / s2.length +
      (matches - transpositions / 2) / matches) /
    3
  );
}

export function jaroWinklerSimilarity(
  a: string,
  b: string,
  prefixScale = 0.1
): number {
  const jaro = jaroSimilarity(a, b);
  const s1 = a.trim().toLowerCase();
  const s2 = b.trim().toLowerCase();

  let prefix = 0;
  const maxPrefix = Math.min(4, s1.length, s2.length);
  for (let i = 0; i < maxPrefix; i++) {
    if (s1[i] === s2[i]) prefix++;
    else break;
  }

  return Math.round((jaro + prefix * prefixScale * (1 - jaro)) * 1000) / 1000;
}

export function diceBigramSimilarity(a: string, b: string): number {
  const s1 = a.trim().toLowerCase().replace(/\s+/g, " ");
  const s2 = b.trim().toLowerCase().replace(/\s+/g, " ");
  if (s1 === s2) return 1;
  if (s1.length < 2 || s2.length < 2) return 0;

  const bigrams1 = new Map<string, number>();
  for (let i = 0; i < s1.length - 1; i++) {
    const bg = s1.slice(i, i + 2);
    bigrams1.set(bg, (bigrams1.get(bg) ?? 0) + 1);
  }

  let intersections = 0;
  for (let i = 0; i < s2.length - 1; i++) {
    const bg = s2.slice(i, i + 2);
    const count = bigrams1.get(bg) ?? 0;
    if (count > 0) {
      bigrams1.set(bg, count - 1);
      intersections++;
    }
  }

  const score = (2 * intersections) / (s1.length - 1 + (s2.length - 1));
  return Math.round(score * 1000) / 1000;
}
