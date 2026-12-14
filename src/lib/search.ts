import { query, vectorText } from "./db";
import { embed } from "./embed";

export type Mode = "vector" | "keyword" | "hybrid";
export type Lang = "fi" | "sv" | "en";
export const LANGS: Lang[] = ["fi", "sv", "en"];

export interface SearchOptions {
  mode?: Mode;
  lang?: Lang | null;
  category?: string | null;
  limit?: number;
  /** Hybrid only: weight of the keyword list in the fusion (vector list = 1). */
  keywordWeight?: number;
}

export interface Hit {
  lang: Lang;
  page_id: number;
  wikidata_id: string | null;
  title: string;
  url: string;
  date_modified: string | null;
  length: number;
  snippet: string;
  /** vector: cosine distance (lower = closer); keyword: MATCH score; hybrid: RRF score */
  score: number;
  vector_rank?: number | null;
  keyword_rank?: number | null;
}

export interface SearchResult {
  mode: Mode;
  hits: Hit[];
  sql: string;
  timings: { embed_ms?: number; sql_ms: number };
  embedProvider?: string;
}

// Columns every search returns, read from `article a`.
const ARTICLE_COLS = `a.lang, a.page_id, a.wikidata_id, a.title, a.url,
       DATE_FORMAT(a.date_modified, '%Y-%m-%d') AS date_modified,
       a.text_chars AS length,
       LEFT(a.text, 360) AS snippet`;

// A category and all its subcategories: a recursive walk of the category tree.
// CAST: in a recursive CTE the first row fixes the column size; subcategory names can be longer.
const CATEGORY_TREE = `cats AS (
  SELECT CAST(? AS VARCHAR(255)) AS name
  UNION
  SELECT l.child FROM category_link l JOIN cats ON l.parent = cats.name)`;

const IN_CATEGORY = `EXISTS (SELECT 1 FROM article_category c JOIN cats ON c.category = cats.name
                 WHERE c.lang = a.lang AND c.page_id = a.page_id)`;

/**
 * Vector search. Without a category, the vector search stands alone in a derived table:
 * ORDER BY VEC_DISTANCE_COSINE(...) LIMIT n directly on article_vector is the shape in which
 * MariaDB uses the HNSW vector index (~1-5 ms). The join to `article` happens afterwards.
 * With a category, MariaDB walks the category tree first and compares only those articles.
 */
function vectorSql(o: SearchOptions): { sql: string; params: (v: string, limit: number) => unknown[] } {
  if (o.category) {
    return {
      sql: `WITH RECURSIVE ${CATEGORY_TREE}
SELECT ${ARTICLE_COLS},
       VEC_DISTANCE_COSINE(v.embedding, VEC_FromText(?)) AS score
FROM article_vector v
JOIN article a USING (lang, page_id)
WHERE ${IN_CATEGORY}${o.lang ? "\n  AND a.lang = ?" : ""}
ORDER BY score
LIMIT ?`,
      params: (v, limit) => [o.category, v, ...(o.lang ? [o.lang] : []), limit],
    };
  }
  return {
    sql: `SELECT ${ARTICLE_COLS}, v.distance AS score
FROM (SELECT lang, page_id,
             VEC_DISTANCE_COSINE(embedding, VEC_FromText(?)) AS distance
      FROM article_vector${o.lang ? "\n      WHERE lang = ?" : ""}
      ORDER BY distance
      LIMIT ?) AS v
JOIN article a USING (lang, page_id)
ORDER BY v.distance`,
    params: (v, limit) => [v, ...(o.lang ? [o.lang] : []), limit],
  };
}

/** MariaDB FULLTEXT (natural language mode). No Finnish stemming, no cross-language matching. */
function keywordSql(o: SearchOptions): { sql: string; params: (q: string, limit: number) => unknown[] } {
  return {
    sql: `${o.category ? `WITH RECURSIVE ${CATEGORY_TREE}\n` : ""}SELECT ${ARTICLE_COLS},
       MATCH(a.title, a.text) AGAINST (?) AS score
FROM article a
WHERE MATCH(a.title, a.text) AGAINST (?)${o.lang ? "\n  AND a.lang = ?" : ""}${o.category ? `\n  AND ${IN_CATEGORY}` : ""}
ORDER BY score DESC
LIMIT ?`,
    params: (q, limit) => [...(o.category ? [o.category] : []), q, q, ...(o.lang ? [o.lang] : []), limit],
  };
}

/**
 * Hybrid search with Reciprocal Rank Fusion, in one statement: the vector top 50 and the
 * full-text top 50 each get a rank, and score = 1/(60 + vector rank) + w/(60 + keyword rank).
 * Scores of the two searches are in different units; RRF only uses positions. The keyword list
 * gets a lower weight w: FULLTEXT has no Finnish stemming and cannot cross languages, and with
 * equal weights it pushed the right article down (scripts/evaluate.mjs).
 */
export const DEFAULT_KEYWORD_WEIGHT = 0.15;
const RRF_K = 60;
const RRF_DEPTH = 50;
function hybridSql(o: SearchOptions): { sql: string; params: (v: string, q: string, limit: number) => unknown[] } {
  const langV = o.lang ? "\n        WHERE lang = ?" : "";
  const langK = o.lang ? " AND lang = ?" : "";
  const cat = o.category ? `${CATEGORY_TREE},\n` : "";
  const catFilter = o.category ? `\nWHERE ${IN_CATEGORY}` : "";
  return {
    sql: `WITH ${o.category ? "RECURSIVE " : ""}${cat}vec AS (
  SELECT lang, page_id, ROW_NUMBER() OVER (ORDER BY distance) AS rnk
  FROM (SELECT lang, page_id,
               VEC_DISTANCE_COSINE(embedding, VEC_FromText(?)) AS distance
        FROM article_vector${langV}
        ORDER BY distance
        LIMIT ${RRF_DEPTH}) AS x),
kw AS (
  SELECT lang, page_id, ROW_NUMBER() OVER (ORDER BY relevance DESC) AS rnk
  FROM (SELECT lang, page_id, MATCH(title, text) AGAINST (?) AS relevance
        FROM article
        WHERE MATCH(title, text) AGAINST (?)${langK}
        ORDER BY relevance DESC
        LIMIT ${RRF_DEPTH}) AS y),
fused AS (
  SELECT lang, page_id FROM vec UNION SELECT lang, page_id FROM kw)
SELECT ${ARTICLE_COLS},
       COALESCE(1 / (${RRF_K} + vec.rnk), 0) + COALESCE(? / (${RRF_K} + kw.rnk), 0) AS score,
       vec.rnk AS vector_rank, kw.rnk AS keyword_rank
FROM fused
JOIN article a USING (lang, page_id)
LEFT JOIN vec USING (lang, page_id)
LEFT JOIN kw USING (lang, page_id)${catFilter}
ORDER BY score DESC
LIMIT ?`,
    params: (v, q, limit) => [
      ...(o.category ? [o.category] : []),
      v,
      ...(o.lang ? [o.lang] : []),
      q,
      q,
      ...(o.lang ? [o.lang] : []),
      o.keywordWeight ?? DEFAULT_KEYWORD_WEIGHT,
      limit,
    ],
  };
}

export async function search(question: string, o: SearchOptions = {}): Promise<SearchResult> {
  const mode = o.mode ?? "vector";
  const limit = Math.min(Math.max(o.limit ?? 10, 1), 50);
  if (mode === "keyword") {
    const { sql, params } = keywordSql(o);
    const r = await query<Hit>(sql, params(question, limit));
    return { mode, hits: r.rows.map(clean), sql, timings: { sql_ms: r.ms } };
  }
  const e = await embed(question);
  const v = vectorText(e.vector);
  if (mode === "vector") {
    const { sql, params } = vectorSql(o);
    const r = await query<Hit>(sql, params(v, limit));
    return { mode, hits: r.rows.map(clean), sql, timings: { embed_ms: e.ms, sql_ms: r.ms }, embedProvider: e.provider };
  }
  const { sql, params } = hybridSql(o);
  const r = await query<Hit>(sql, params(v, question, limit));
  return { mode, hits: r.rows.map(clean), sql, timings: { embed_ms: e.ms, sql_ms: r.ms }, embedProvider: e.provider };
}

function clean(h: Hit): Hit {
  return { ...h, score: Number(h.score), snippet: plainSnippet(h.snippet, h.title) };
}

/** Article text is Markdown that starts with the title; show readable prose instead. */
export function plainSnippet(text: string, title: string): string {
  return text
    .replace(/^#\s*.*\n/, "")
    .replace(new RegExp(`^${escapeRe(title)}\\s*\\n`), "")
    .replace(/[#*_`>|]/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 280);
}

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export interface LangVersion {
  wikidata_id: string;
  lang: Lang;
  page_id: number;
  title: string;
  url: string;
  length: number;
  date_modified: string | null;
}

/** The same topics in every language we have: one query on wikidata_id. */
export async function languageVersions(wikidataIds: string[]): Promise<Record<string, LangVersion[]>> {
  const ids = [...new Set(wikidataIds.filter(Boolean))];
  if (!ids.length) return {};
  const { rows } = await query<LangVersion>(
    `SELECT wikidata_id, lang, page_id, title, url, text_chars AS length,
            DATE_FORMAT(date_modified, '%Y-%m-%d') AS date_modified
     FROM article WHERE wikidata_id IN (${ids.map(() => "?").join(",")})
     ORDER BY FIELD(lang, 'fi', 'sv', 'en')`,
    ids,
  );
  const out: Record<string, LangVersion[]> = {};
  for (const r of rows) (out[r.wikidata_id] ??= []).push(r);
  return out;
}

export interface FullArticle {
  lang: Lang;
  page_id: number;
  wikidata_id: string | null;
  title: string;
  url: string;
  date_modified: string | null;
  rev_id: number;
  text: string;
}

export async function articles(keys: { lang: string; page_id: number }[]): Promise<FullArticle[]> {
  if (!keys.length) return [];
  const { rows } = await query<FullArticle>(
    `SELECT lang, page_id, wikidata_id, title, url, rev_id,
            DATE_FORMAT(date_modified, '%Y-%m-%d') AS date_modified, text
     FROM article WHERE (lang, page_id) IN (${keys.map(() => "(?, ?)").join(",")})`,
    keys.flatMap((k) => [k.lang, k.page_id]),
  );
  const order = new Map(keys.map((k, i) => [`${k.lang}:${k.page_id}`, i]));
  return rows.sort((a, b) => order.get(`${a.lang}:${a.page_id}`)! - order.get(`${b.lang}:${b.page_id}`)!);
}

export async function categorySuggestions(prefix: string): Promise<string[]> {
  const { rows } = await query<{ category: string; n: number }>(
    `SELECT category, COUNT(*) AS n FROM article_category
     WHERE category LIKE CONCAT('%', ?, '%')
     GROUP BY category ORDER BY n DESC LIMIT 12`,
    [prefix],
  );
  return rows.map((r) => r.category);
}
