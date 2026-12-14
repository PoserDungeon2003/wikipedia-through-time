"use client";

import { useEffect, useState } from "react";
import type { Hit, LangVersion, Mode } from "@/lib/search";
import { Examples, fmtMs, Hood, LangBadge, nth, Skeleton } from "./shared";

interface SearchResponse {
  mode: Mode;
  hits: Hit[];
  sql: string;
  timings: { embed_ms?: number; sql_ms: number };
  versions: Record<string, LangVersion[]>;
  error?: string;
}

const EXAMPLES: [string, string][] = [
  ["en", "Which peace treaty ended the Winter War?"],
  ["sv", "Fångläger efter inbördeskriget 1918"],
  ["fi", "Kuka johti Suomen armeijaa talvisodassa?"],
  ["en", "Finland's first female members of parliament"],
];

const MODES: { id: Mode; label: string; hint: string }[] = [
  { id: "vector", label: "Semantic", hint: "MariaDB Vector: bge-m3 embeddings, HNSW index, cosine distance" },
  { id: "hybrid", label: "Hybrid", hint: "Vector + full-text, fused with weighted Reciprocal Rank Fusion in one SQL statement" },
  { id: "keyword", label: "Keyword", hint: "Classic MariaDB FULLTEXT — what Wikipedia search mostly does today" },
];

export function SearchTab({ initial }: { initial?: string }) {
  const [q, setQ] = useState(initial ?? "");
  const [mode, setMode] = useState<Mode>("vector");
  const [lang, setLang] = useState("");
  const [category, setCategory] = useState("");
  const [cats, setCats] = useState<string[]>([]);
  const [data, setData] = useState<SearchResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function go(question = q, m = mode) {
    if (!question.trim()) return;
    setQ(question);
    setLoading(true);
    setError(null);
    try {
      const p = new URLSearchParams({ q: question, mode: m, limit: "10" });
      if (lang) p.set("lang", lang);
      if (category) p.set("category", category);
      const res = await fetch(`/api/search?${p}`);
      const d = (await res.json()) as SearchResponse;
      if (d.error) throw new Error(d.error);
      setData(d);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (category.length < 2) return setCats([]);
    const t = setTimeout(async () => {
      const r = await fetch(`/api/categories?q=${encodeURIComponent(category)}`);
      setCats(await r.json());
    }, 200);
    return () => clearTimeout(t);
  }, [category]);

  return (
    <>
      <p className="intro">
        Search the <strong>History of Finland</strong> articles by meaning, in Finnish, Swedish or English — and find
        answers written in a language you didn&apos;t search in. Switch to <em>Keyword</em> to see what plain full-text
        search misses.
      </p>
      <form
        className="ask"
        onSubmit={(e) => {
          e.preventDefault();
          go();
        }}
      >
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search in any language…" aria-label="Search" />
        <button className={`btn ${loading ? "busy" : ""}`} disabled={loading || !q.trim()}>
          Search
        </button>
      </form>
      <div className="controls">
        <div className="seg" role="group" aria-label="Search mode">
          {MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              title={m.hint}
              aria-pressed={mode === m.id}
              onClick={() => {
                setMode(m.id);
                if (q.trim()) go(q, m.id);
              }}
            >
              {m.label}
            </button>
          ))}
        </div>
        <label>
          Language{" "}
          <select value={lang} onChange={(e) => setLang(e.target.value)}>
            <option value="">all</option>
            <option value="fi">Finnish</option>
            <option value="sv">Swedish</option>
            <option value="en">English</option>
          </select>
        </label>
        <label>
          Category{" "}
          <input
            type="text"
            list="cat-list"
            value={category}
            placeholder="e.g. Talvisota"
            onChange={(e) => setCategory(e.target.value)}
          />
          <datalist id="cat-list">
            {cats.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </label>
      </div>
      <Examples items={EXAMPLES} onPick={(x) => go(x)} />

      {error && <div className="error">{error}</div>}
      {loading && <Skeleton cards={4} label="Embedding the question and searching MariaDB…" />}
      {data && !loading && (
        <div className="section">
          <h2>
            {data.hits.length} results · {MODES.find((m) => m.id === data.mode)?.label}
          </h2>
          <div className="hits">
            {data.hits.map((h, i) => {
              const others = (h.wikidata_id && data.versions[h.wikidata_id]?.filter((v) => v.lang !== h.lang)) || [];
              return (
                <div className="hit stagger" style={nth(i)} key={`${h.lang}:${h.page_id}`}>
                  <div className="hit-top">
                    <LangBadge lang={h.lang} />
                    <a className="hit-title" href={h.url} target="_blank" rel="noreferrer">
                      {h.title}
                    </a>
                    <span className="hit-meta">
                      {scoreLabel(data.mode, h)} · {h.length.toLocaleString()} chars · {h.date_modified}
                    </span>
                  </div>
                  <p>{h.snippet}…</p>
                  {others.length > 0 && (
                    <div className="versions">
                      Also in:
                      {others.map((v) => (
                        <a key={v.lang} href={v.url} target="_blank" rel="noreferrer">
                          <LangBadge lang={v.lang} /> {v.title}
                        </a>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <Hood
            title="the SQL MariaDB ran"
            sql={data.sql}
            timing={[data.timings.embed_ms !== undefined && `embed ${fmtMs(data.timings.embed_ms)}`, `SQL ${fmtMs(data.timings.sql_ms)}`]
              .filter(Boolean)
              .join(" · ")}
          />
        </div>
      )}
    </>
  );
}

function scoreLabel(mode: Mode, h: Hit) {
  if (mode === "vector") return `distance ${h.score.toFixed(3)}`;
  if (mode === "keyword") return `relevance ${h.score.toFixed(1)}`;
  const parts = [h.vector_rank && `vector #${h.vector_rank}`, h.keyword_rank && `keyword #${h.keyword_rank}`].filter(Boolean);
  return parts.join(", ") || `RRF ${h.score.toFixed(4)}`;
}
