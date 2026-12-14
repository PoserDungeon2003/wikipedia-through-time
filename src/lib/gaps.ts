import { query, vectorText } from "./db";
import { embed } from "./embed";
import { languageVersions, LANGS, type LangVersion } from "./search";

export const STUB_CHARS = 1500;

export interface Topic {
  wikidata_id: string | null;
  distance: number;
  versions: LangVersion[];
  missing: string[];
  /** A version under STUB_CHARS, or under a fifth of the longest version. */
  weak: string[];
}

/**
 * The semantic neighbourhood of a question, grouped by topic (wikidata_id): which related topics
 * are missing in a language, or thin compared with the other editions. Vector search finds the
 * neighbourhood across all three languages at once; SQL does the grouping.
 */
const NEIGHBOURHOOD_SQL = `SELECT a.wikidata_id, MIN(nn.distance) AS distance,
       MIN(CONCAT(a.lang, ':', a.page_id)) AS any_key
FROM (SELECT lang, page_id,
             VEC_DISTANCE_COSINE(embedding, VEC_FromText(?)) AS distance
      FROM article_vector
      ORDER BY distance
      LIMIT 120) AS nn
JOIN article a USING (lang, page_id)
GROUP BY COALESCE(a.wikidata_id, CONCAT(a.lang, ':', a.page_id))
ORDER BY distance
LIMIT 25`;

export async function neighbourhoodGaps(q: string) {
  const e = await embed(q);
  const r = await query<{ wikidata_id: string | null; distance: number; any_key: string }>(
    NEIGHBOURHOOD_SQL,
    [vectorText(e.vector)],
  );
  const versions = await languageVersions(r.rows.map((x) => x.wikidata_id ?? ""));
  const loose = r.rows.filter((x) => !x.wikidata_id).map((x) => x.any_key.split(":"));
  const looseRows = loose.length
    ? (
        await query<LangVersion>(
          `SELECT NULL AS wikidata_id, lang, page_id, title, url, text_chars AS length,
                  DATE_FORMAT(date_modified, '%Y-%m-%d') AS date_modified
           FROM article WHERE (lang, page_id) IN (${loose.map(() => "(?, ?)").join(",")})`,
          loose.flat(),
        )
      ).rows
    : [];
  const topics: Topic[] = r.rows.map((x) => {
    const v = x.wikidata_id
      ? versions[x.wikidata_id] ?? []
      : looseRows.filter((l) => `${l.lang}:${l.page_id}` === x.any_key);
    const longest = Math.max(...v.map((y) => y.length), 0);
    return {
      wikidata_id: x.wikidata_id,
      distance: Number(x.distance),
      versions: v,
      missing: LANGS.filter((l) => !v.some((y) => y.lang === l)),
      weak: v.filter((y) => y.length < STUB_CHARS || y.length < longest / 5).map((y) => y.lang),
    };
  });
  return { topics, sql: NEIGHBOURHOOD_SQL, timings: { embed_ms: e.ms, sql_ms: r.ms } };
}

const CATEGORY_ARTICLES = (withCategory: boolean) =>
  withCategory
    ? `WITH RECURSIVE cats AS (
  SELECT CAST(? AS VARCHAR(255)) AS name
  UNION
  SELECT l.child FROM category_link l JOIN cats ON l.parent = cats.name),
arts AS (
  -- STRAIGHT_JOIN: start from the category's articles; otherwise the optimizer scans all of article.
  SELECT DISTINCT a.lang, a.page_id, a.wikidata_id, a.title, a.url, a.text_chars AS len
  FROM cats
  STRAIGHT_JOIN article_category c ON c.category = cats.name
  STRAIGHT_JOIN article a ON a.lang = c.lang AND a.page_id = c.page_id)`
    : `WITH arts AS (
  SELECT lang, page_id, wikidata_id, title, url, text_chars AS len FROM article)`;

/** Coverage of a category (and all its subcategories) per language, and its biggest gaps. */
export async function categoryCoverage(category: string | null, target: "sv" | "en") {
  const withCat = Boolean(category);
  const p = withCat ? [category] : [];
  const coverageSql = `${CATEGORY_ARTICLES(withCat)}
SELECT lang, COUNT(*) AS articles, ROUND(AVG(len)) AS avg_chars,
       SUM(len < ${STUB_CHARS}) AS stubs
FROM arts
GROUP BY lang
ORDER BY FIELD(lang, 'fi', 'sv', 'en')`;
  // The longest Finnish articles with no version in the target language: translation candidates.
  const missingSql = `${CATEGORY_ARTICLES(withCat)}
SELECT f.title, f.url, f.len AS fi_chars,
       (SELECT GROUP_CONCAT(o.lang) FROM article o
        WHERE o.wikidata_id = f.wikidata_id AND o.lang <> 'fi') AS other_langs
FROM arts f
WHERE f.lang = 'fi'
  AND f.title NOT LIKE 'Luettelo%' AND f.title NOT LIKE 'Lista %'   -- skip list articles
  AND NOT EXISTS (SELECT 1 FROM article t
                  WHERE t.wikidata_id = f.wikidata_id AND t.lang = ?)
ORDER BY f.len DESC
LIMIT 15`;
  const [cov, miss] = await Promise.all([
    query<{ lang: string; articles: number; avg_chars: number; stubs: number }>(coverageSql, p),
    query<{ title: string; url: string; fi_chars: number; other_langs: string | null }>(missingSql, [...p, target]),
  ]);
  return {
    coverage: cov.rows,
    missing: miss.rows,
    sql: { coverage: coverageSql, missing: missingSql },
    timings: { coverage_ms: cov.ms, missing_ms: miss.ms },
  };
}
