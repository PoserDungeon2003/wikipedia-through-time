"use client";

import { useEffect, useState } from "react";
import type { Topic } from "@/lib/gaps";
import { Examples, fmtMs, Hood, LANG_NAME, LangBadge, nth, Skeleton } from "./shared";

interface GapsResponse {
  neighbourhood: { topics: Topic[]; sql: string; timings: { embed_ms: number; sql_ms: number } } | null;
  category: {
    name: string | null;
    target: "sv" | "en";
    coverage: { lang: string; articles: number; avg_chars: number; stubs: number }[];
    missing: { title: string; url: string; fi_chars: number; other_langs: string | null }[];
    sql: { coverage: string; missing: string };
    timings: { coverage_ms: number; missing_ms: number };
  };
  error?: string;
}

const EXAMPLES: [string, string][] = [
  ["en", "Prison camps after the Civil War"],
  ["en", "Women's suffrage in Finland"],
  ["en", "Sámi history"],
  ["en", "Swedish rule in Finland"],
];

const LANGS = ["fi", "sv", "en"] as const;

export function GapsTab() {
  const [q, setQ] = useState("");
  const [category, setCategory] = useState("");
  const [target, setTarget] = useState<"sv" | "en">("en");
  const [cats, setCats] = useState<string[]>([]);
  const [data, setData] = useState<GapsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function go(question = q, cat = category, tgt = target) {
    setQ(question);
    setLoading(true);
    setError(null);
    try {
      const p = new URLSearchParams({ target: tgt });
      if (question.trim()) p.set("q", question);
      if (cat.trim()) p.set("category", cat);
      const d = (await (await fetch(`/api/gaps?${p}`)).json()) as GapsResponse;
      if (d.error) throw new Error(d.error);
      setData(d);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    go("", "", "en");
    // Load the whole-dataset coverage once on first view.
  }, []);

  useEffect(() => {
    if (category.length < 2) return setCats([]);
    const t = setTimeout(async () => setCats(await (await fetch(`/api/categories?q=${encodeURIComponent(category)}`)).json()), 200);
    return () => clearTimeout(t);
  }, [category]);

  const cov = data?.category.coverage ?? [];
  const fiCount = cov.find((c) => c.lang === "fi")?.articles ?? 0;

  return (
    <>
      <p className="intro">
        For editors: where is coverage thin? Describe a theme and MariaDB finds the related topics by meaning, then shows
        which languages <strong>lack an article</strong> or have only a <strong>stub</strong>. Narrow to a category to
        get a translation to-do list: the longest Finnish articles with no {LANG_NAME[target]} version.
      </p>
      <form
        className="ask"
        onSubmit={(e) => {
          e.preventDefault();
          go();
        }}
      >
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="A theme, e.g. women's suffrage" aria-label="Theme" />
        <button className={`btn ${loading ? "busy" : ""}`} disabled={loading}>
          Find gaps
        </button>
      </form>
      <div className="controls">
        <label>
          Category{" "}
          <input type="text" list="gap-cats" value={category} placeholder="all of History of Finland" onChange={(e) => setCategory(e.target.value)} />
          <datalist id="gap-cats">
            {cats.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </label>
        <label>
          Translate into{" "}
          <select
            value={target}
            onChange={(e) => {
              const t = e.target.value as "sv" | "en";
              setTarget(t);
              go(q, category, t);
            }}
          >
            <option value="en">English</option>
            <option value="sv">Swedish</option>
          </select>
        </label>
      </div>
      <Examples items={EXAMPLES} onPick={(x) => go(x)} />

      {error && <div className="error">{error}</div>}
      {loading && <Skeleton cards={4} label="Querying MariaDB…" />}

      {data?.neighbourhood && !loading && (
        <div className="section">
          <h2>Topics related to “{q}”</h2>
          <div className="topics">
            {data.neighbourhood.topics.map((t, i) => {
              const main = t.versions.find((v) => v.lang === "en") ?? t.versions[0];
              const lens = Object.fromEntries(t.versions.map((v) => [v.lang, v.length]));
              return (
                <div className="topic stagger" style={nth(i)} key={t.wikidata_id ?? i}>
                  <span className="langs">
                    {LANGS.map((l) => {
                      const v = t.versions.find((x) => x.lang === l);
                      const state = t.missing.includes(l) ? "missing" : t.weak.includes(l) ? "weak" : undefined;
                      return v ? (
                        <a key={l} href={v.url} target="_blank" rel="noreferrer" title={`${v.title} — ${v.length.toLocaleString()} chars`}>
                          <LangBadge lang={l} state={state} />
                        </a>
                      ) : (
                        <LangBadge key={l} lang={l} state="missing" />
                      );
                    })}
                  </span>
                  <a className="name" href={main?.url} target="_blank" rel="noreferrer">
                    {main?.title}
                  </a>
                  <span className="note">
                    {t.missing.length > 0 && `missing in ${t.missing.map((l) => LANG_NAME[l]).join(", ")}`}
                    {t.missing.length > 0 && t.weak.length > 0 && " · "}
                    {t.weak.length > 0 && `thin in ${t.weak.map((l) => `${LANG_NAME[l]} (${lens[l]?.toLocaleString()} chars)`).join(", ")}`}
                  </span>
                </div>
              );
            })}
          </div>
          <Hood
            title="semantic neighbourhood, grouped by Wikidata topic"
            sql={data.neighbourhood.sql}
            timing={`embed ${fmtMs(data.neighbourhood.timings.embed_ms)} · SQL ${fmtMs(data.neighbourhood.timings.sql_ms)}`}
          />
        </div>
      )}

      {data && !loading && (
        <div className="section">
          <h2>Coverage{data.category.name ? ` of category “${data.category.name}” and its subcategories` : " of the whole dataset"}</h2>
          <div className="card">
            <table className="cov">
              <thead>
                <tr>
                  <th>Edition</th>
                  <th>Articles</th>
                  <th style={{ width: "34%" }}>vs. Finnish</th>
                  <th>Avg. length</th>
                  <th>Stubs (&lt;1,500 chars)</th>
                </tr>
              </thead>
              <tbody>
                {cov.map((c, i) => (
                  <tr key={c.lang} className="stagger" style={nth(i)}>
                    <td>
                      <LangBadge lang={c.lang} /> {LANG_NAME[c.lang]}
                    </td>
                    <td>{c.articles.toLocaleString()}</td>
                    <td>
                      <div className="bar">
                        <span style={{ ...nth(i), width: `${Math.min(100, (100 * c.articles) / (fiCount || 1))}%`, background: `var(--${c.lang})` }} />
                      </div>
                    </td>
                    <td>{c.avg_chars.toLocaleString()} chars</td>
                    <td>
                      {c.stubs.toLocaleString()} ({Math.round((100 * c.stubs) / c.articles)}%)
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="section">
            <h2>Translation candidates: longest Finnish articles with no {LANG_NAME[data.category.target]} version</h2>
            <div className="topics">
              {data.category.missing.map((m, i) => (
                <div className="topic stagger" style={nth(i)} key={m.url}>
                  <span className="langs">
                    {LANGS.map((l) =>
                      l === "fi" || m.other_langs?.includes(l) ? <LangBadge key={l} lang={l} /> : <LangBadge key={l} lang={l} state="missing" />,
                    )}
                  </span>
                  <a className="name" href={m.url} target="_blank" rel="noreferrer">
                    {m.title}
                  </a>
                  <span className="note">{m.fi_chars.toLocaleString()} chars in Finnish</span>
                </div>
              ))}
            </div>
          </div>
          <Hood
            title="coverage and gap queries (recursive category walk)"
            sql={[data.category.sql.coverage, data.category.sql.missing]}
            timing={`${fmtMs(data.category.timings.coverage_ms)} + ${fmtMs(data.category.timings.missing_ms)}`}
          />
        </div>
      )}
    </>
  );
}
