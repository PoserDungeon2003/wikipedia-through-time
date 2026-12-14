"use client";

import { useEffect, useState } from "react";
import { Answer, Examples, LANG_NAME, LangBadge, nth, Quote, revisionUrl, Skeleton, SkeletonLines, StreamFooter, useAnswerStream } from "./shared";

interface Candidate {
  wikidata_id: string;
  distance: number;
  titles: Record<string, string>;
}

const EXAMPLES: [string, string][] = [
  ["en", "Finnish Civil War"],
  ["en", "Continuation War"],
  ["en", "Åland crisis"],
  ["en", "Mannerheim"],
  ["en", "Finnish War of 1808–1809"],
];

export function CompareTab() {
  const [q, setQ] = useState("");
  const [active, setActive] = useState<{ n: number; cited_text: string } | null>(null);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const { state, run } = useAnswerStream("/api/compare");

  const topicMeta = state.metas.find((m) => m.stage === "topic") as { candidates: Candidate[] } | undefined;
  const versionsMeta = state.metas.find((m) => m.stage === "versions") as { wikidata_id: string } | undefined;
  // Keep the alternatives from the last topic search when the reader picks one of them.
  useEffect(() => {
    if (topicMeta) setCandidates(topicMeta.candidates);
  }, [topicMeta]);
  const shownCandidates = topicMeta?.candidates ?? candidates;

  function go(topic = q) {
    if (!topic.trim()) return;
    setQ(topic);
    setActive(null);
    run({ q: topic });
  }

  const longest = Math.max(...state.sources.map((s) => s.total_chars), 1);

  return (
    <>
      <p className="intro">
        The Finnish, Swedish and English articles on the same topic are written by different communities, not
        translated. Name a topic and Gemini compares the editions: <strong>what only one of them says</strong>, where
        they disagree, and differences in framing a neutral reader should know about. Every point is cited.
      </p>
      <form
        className="ask"
        onSubmit={(e) => {
          e.preventDefault();
          go();
        }}
      >
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="A topic, e.g. the Finnish Civil War" aria-label="Topic" />
        <button className={`btn ${state.running ? "busy" : ""}`} disabled={state.running || !q.trim()}>
          Compare
        </button>
      </form>
      <Examples items={EXAMPLES} onPick={go} />

      {state.error && <div className="error">{state.error}</div>}
      {state.running && !state.sources.length && <Skeleton cards={2} label="Finding the topic in MariaDB…" />}

      {state.sources.length > 0 && (
        <div className="section">
          <h2>Editions of {versionsMeta?.wikidata_id ?? "this topic"}</h2>
          <div className="card">
            <table className="cov">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Edition</th>
                  <th>Article</th>
                  <th>Length</th>
                  <th style={{ width: "30%" }} />
                  <th>Revision</th>
                </tr>
              </thead>
              <tbody>
                {state.sources.map((s, i) => (
                  <tr key={s.n} className="stagger" style={nth(i)}>
                    <td>{s.n}</td>
                    <td>
                      <LangBadge lang={s.lang} /> {LANG_NAME[s.lang]}
                    </td>
                    <td>
                      <a href={s.url} target="_blank" rel="noreferrer">
                        {s.title}
                      </a>
                    </td>
                    <td>{s.total_chars.toLocaleString()} chars</td>
                    <td>
                      <div className="bar">
                        <span style={{ ...nth(i), width: `${(100 * s.total_chars) / longest}%`, background: `var(--${s.lang})` }} />
                      </div>
                    </td>
                    <td>
                      <a href={revisionUrl(s.lang, s.rev_id)} target="_blank" rel="noreferrer">
                        {s.date_modified}
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {shownCandidates.length > 1 && (
            <div className="cands">
              <span className="muted">Not the topic you meant?</span>
              {shownCandidates.slice(1).map((c, i) => (
                <button
                  key={c.wikidata_id}
                  className="chip"
                  style={nth(i)}
                  onClick={() => {
                    setActive(null);
                    run({ wikidata_id: c.wikidata_id });
                  }}
                >
                  {c.titles.en ?? c.titles.sv ?? c.titles.fi}
                </button>
              ))}
            </div>
          )}

          <div className="section">
            <h2>How the editions differ</h2>
            <div className="card">
              {state.blocks.length === 0 && state.running && (
                <SkeletonLines label={`Gemini is reading ${state.sources.length} editions…`} />
              )}
              <Answer blocks={state.blocks} running={state.running} active={active} onCite={setActive} />
              <Quote cite={active} sources={state.sources} />
            </div>
            <StreamFooter state={state} />
          </div>
        </div>
      )}
    </>
  );
}
