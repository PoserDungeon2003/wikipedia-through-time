"use client";

import { useState } from "react";
import { Answer, Examples, Quote, SkeletonLines, Sources, StreamFooter, useAnswerStream, type Block } from "./shared";

type Variant = "ask" | "factcheck";

const COPY: Record<Variant, { intro: React.ReactNode; placeholder: string; button: string; examples: [string, string][]; working: string }> = {
  ask: {
    intro: (
      <>
        Ask a question in any language. MariaDB finds the most relevant articles (vector + full-text in one query), and
        Gemini answers <strong>only from those articles</strong>, citing the passage behind each sentence. Click a
        number to see the exact text, and open the revision it came from.
      </>
    ),
    placeholder: "Ask about the history of Finland…",
    button: "Ask",
    examples: [
      ["en", "Why did Finland lose Karelia, and what happened to the people who lived there?"],
      ["en", "What was the Diet of Porvoo and why does it matter?"],
      ["sv", "Hur fick finska kvinnor rösträtt 1906?"],
      ["fi", "Mitä tapahtui Lapin sodassa?"],
    ],
    working: "Retrieving articles from MariaDB…",
  },
  factcheck: {
    intro: (
      <>
        Paste a claim — from a news story, a school essay or another AI. It is checked against what Wikipedia says,
        with the conflicting or confirming passages quoted. The model is told not to use its own knowledge, so the
        verdict reflects <strong>Wikipedia&apos;s</strong> account, which strives for a neutral point of view.
      </>
    ),
    placeholder: "e.g. The Winter War ended with the Treaty of Tartu in 1920.",
    button: "Check",
    examples: [
      ["en", "The Winter War ended with the Treaty of Tartu in 1920."],
      ["en", "Finland declared independence from Russia on 6 December 1917."],
      ["en", "Mannerheim was the first President of Finland."],
      ["en", "Finnish women were the first in the world to be allowed to stand for parliament."],
    ],
    working: "Finding the relevant articles…",
  },
};

const VERDICTS = ["PARTLY SUPPORTED", "NOT IN SOURCES", "SUPPORTED", "CONTRADICTED"];
const VERDICT_ICON: Record<string, string> = { SUPPORTED: "✓", PARTLY: "~", CONTRADICTED: "✕", NOT: "?" };

/** Pull the "VERDICT: X" first line out of the answer text. */
function splitVerdict(blocks: Block[]): { verdict: string | null; blocks: Block[] } {
  const first = blocks[0];
  if (!first) return { verdict: null, blocks };
  const m = first.text.match(/^\s*VERDICT:\s*([A-Z ]+?)\s*(\n|$)/);
  if (!m) return { verdict: null, blocks };
  const verdict = VERDICTS.find((v) => m[1].startsWith(v)) ?? m[1];
  return { verdict, blocks: [{ ...first, text: first.text.slice(m[0].length).replace(/^\s+/, "") }, ...blocks.slice(1)] };
}

export function AskTab({ variant }: { variant: Variant }) {
  const copy = COPY[variant];
  const [q, setQ] = useState("");
  const [active, setActive] = useState<{ n: number; cited_text: string } | null>(null);
  const { state, run } = useAnswerStream(variant === "ask" ? "/api/ask" : "/api/factcheck");

  function go(question = q) {
    if (!question.trim()) return;
    setQ(question);
    setActive(null);
    run(variant === "ask" ? { q: question } : { claim: question });
  }

  const { verdict, blocks } = variant === "factcheck" ? splitVerdict(state.blocks) : { verdict: null, blocks: state.blocks };
  const answering = state.running && state.sources.length > 0;

  return (
    <>
      <p className="intro">{copy.intro}</p>
      <form
        className="ask"
        onSubmit={(e) => {
          e.preventDefault();
          go();
        }}
      >
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={copy.placeholder} aria-label={copy.button} />
        <button className={`btn ${state.running ? "busy" : ""}`} disabled={state.running || !q.trim()}>
          {copy.button}
        </button>
      </form>
      <Examples items={copy.examples} onPick={go} />

      {state.error && <div className="error">{state.error}</div>}
      {state.running && !state.sources.length && (
        <div className="section split" aria-busy="true">
          <div>
            <h2>{variant === "ask" ? "Answer" : "Verdict"}</h2>
            <div className="card">
              <SkeletonLines label={copy.working} />
            </div>
          </div>
          <div>
            <h2>Sources</h2>
            <div className="skeleton" style={{ marginTop: 0 }}>
              {[0, 1, 2].map((i) => (
                <div className="skel-card" key={i}>
                  <div className="skel w75" />
                  <div className="skel w60" />
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {state.sources.length > 0 && (
        <div className="section split">
          <div>
            <h2>{variant === "ask" ? "Answer" : "Verdict"}</h2>
            <div className="card">
              {verdict && (
                <div className={`verdict ${verdict.split(" ")[0]}`}>
                  <span className="vi">
                    <span>{VERDICT_ICON[verdict.split(" ")[0]] ?? "?"}</span>
                  </span>
                  {verdict.toLowerCase()}
                </div>
              )}
              {blocks.length === 0 && answering && <SkeletonLines label={`Gemini is reading ${state.sources.length} articles…`} />}
              <Answer blocks={blocks} running={state.running} active={active} onCite={setActive} />
              <Quote cite={active} sources={state.sources} />
            </div>
            <StreamFooter state={state} />
          </div>
          <div>
            <h2>Sources</h2>
            <Sources sources={state.sources} active={active?.n ?? null} />
          </div>
        </div>
      )}
    </>
  );
}
