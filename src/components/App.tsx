"use client";

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { AskTab } from "./AskTab";
import { CompareTab } from "./CompareTab";
import { GapsTab } from "./GapsTab";
import { SearchTab } from "./SearchTab";
import { CountUp } from "./shared";

const TABS = [
  { id: "ask", label: "Ask" },
  { id: "search", label: "Semantic search" },
  { id: "factcheck", label: "Fact-check" },
  { id: "compare", label: "Compare languages" },
  { id: "gaps", label: "Coverage gaps" },
] as const;
type TabId = (typeof TABS)[number]["id"];

interface Stats {
  mariadb: string;
  articles: Record<string, number>;
  vectors: number;
  topicsInAllThree: number;
  error?: string;
}

export function App() {
  const [tab, setTab] = useState<TabId>("ask");
  const [stats, setStats] = useState<Stats | null>(null);
  const tabRefs = useRef<Partial<Record<TabId, HTMLButtonElement | null>>>({});
  const [ink, setInk] = useState<{ left: number; width: number } | null>(null);

  // Move the underline to the selected tab (and keep it there when the window resizes).
  useLayoutEffect(() => {
    const place = () => {
      const el = tabRefs.current[tab];
      if (el) setInk({ left: el.offsetLeft + 8, width: el.offsetWidth - 16 });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [tab]);

  useEffect(() => {
    const fromHash = window.location.hash.slice(1) as TabId;
    if (TABS.some((t) => t.id === fromHash)) setTab(fromHash);
    fetch("/api/stats")
      .then((r) => r.json())
      .then(setStats)
      .catch((e: Error) => setStats({ error: e.message } as Stats));
  }, []);

  function select(id: TabId) {
    setTab(id);
    history.replaceState(null, "", `#${id}`);
  }

  const total = stats?.articles ? Object.values(stats.articles).reduce((a, b) => a + b, 0) : 0;

  return (
    <>
      <header className="masthead">
        <div className="wrap">
          <div className="brand">
            <h1>Wikipedia Through Time</h1>
            <span className="tag">Ask the history of Finland — answers grounded in Wikipedia, retrieved by MariaDB Vector</span>
          </div>
          <div className="stats">
            {stats && !stats.error ? (
              <>
                <span style={{ "--i": 0 } as CSSProperties}>
                  <span className="dot" />
                  MariaDB <b>{stats.mariadb.split("-")[0]}</b>
                </span>
                <span style={{ "--i": 1 } as CSSProperties}>
                  <b><CountUp value={total} /></b> articles (fi {stats.articles.fi?.toLocaleString()} · sv{" "}
                  {stats.articles.sv?.toLocaleString()} · en {stats.articles.en?.toLocaleString()})
                </span>
                <span style={{ "--i": 2 } as CSSProperties}>
                  <b><CountUp value={stats.vectors} /></b> bge-m3 vectors · HNSW index
                </span>
                <span style={{ "--i": 3 } as CSSProperties}>
                  <b><CountUp value={stats.topicsInAllThree} /></b> topics in all three languages
                </span>
              </>
            ) : (
              <span>
                <span className="dot off" />
                {stats?.error ?? "Connecting to MariaDB…"}
              </span>
            )}
          </div>
          <nav className="tabs" role="tablist">
            {TABS.map((t) => (
              <button
                key={t.id}
                ref={(el) => {
                  tabRefs.current[t.id] = el;
                }}
                role="tab"
                className="tab"
                aria-selected={tab === t.id}
                onClick={() => select(t.id)}
              >
                {t.label}
              </button>
            ))}
            {ink && <span className="tab-ink" style={{ width: ink.width, transform: `translateX(${ink.left}px)` }} />}
          </nav>
        </div>
      </header>
      <main className="wrap">
        {/* Tabs stay mounted so a running answer survives switching tabs. */}
        <div className="panel" hidden={tab !== "ask"}><AskTab variant="ask" /></div>
        <div className="panel" hidden={tab !== "search"}><SearchTab /></div>
        <div className="panel" hidden={tab !== "factcheck"}><AskTab variant="factcheck" /></div>
        <div className="panel" hidden={tab !== "compare"}><CompareTab /></div>
        <div className="panel" hidden={tab !== "gaps"}><GapsTab /></div>
      </main>
      <footer>
        <div className="wrap">
          <p>
            Data: Wikipedia articles in category <em>Suomen historia</em> and their Swedish and English counterparts
            (FineWiki, August 2025 snapshot; <a href="https://github.com/MariaDB/mariadb-wikipedia-datasets">MariaDB dataset S</a>).
            Text © Wikipedia contributors, <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>.
          </p>
          <p>
            Retrieval: MariaDB <code>VECTOR(1024)</code> + HNSW index and <code>FULLTEXT</code>, fused in SQL. Answers: Gemini,
            constrained to the retrieved articles, with citations to the exact revision.
          </p>
        </div>
      </footer>
    </>
  );
}
