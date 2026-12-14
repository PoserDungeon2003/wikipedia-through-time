"use client";

import { Fragment, useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { Source, StreamEvent } from "@/lib/rag";

export const LANG_NAME: Record<string, string> = { fi: "Finnish", sv: "Swedish", en: "English" };

export function LangBadge({ lang, state }: { lang: string; state?: "missing" | "weak" }) {
  const title =
    state === "missing"
      ? `No ${LANG_NAME[lang]} article`
      : state === "weak"
        ? `${LANG_NAME[lang]} article is a stub or much shorter than the others`
        : `${LANG_NAME[lang]} Wikipedia`;
  return (
    <span className={`lang ${lang} ${state ?? ""}`} title={title}>
      {lang}
    </span>
  );
}

/** Position in a staggered list, read by the .stagger animation delay. */
export const nth = (i: number) => ({ "--i": i }) as CSSProperties;

/** A number that counts up from zero when it first appears. */
export function CountUp({ value, ms = 900 }: { value: number; ms?: number }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let raf = 0;
    const t0 = performance.now();
    const step = (t: number) => {
      const p = still ? 1 : Math.min(1, (t - t0) / ms);
      setN(Math.round(value * (1 - Math.pow(1 - p, 3))));
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, ms]);
  return <>{n.toLocaleString()}</>;
}

/** Shimmering placeholder cards shown while results load. */
export function Skeleton({ cards = 3, label }: { cards?: number; label?: string }) {
  return (
    <div className="section" aria-busy="true">
      {label && <div className="loading">{label}</div>}
      <div className="skeleton">
        {Array.from({ length: cards }, (_, i) => (
          <div className="skel-card stagger" key={i} style={nth(i)}>
            <div className="skel title" />
            <div className="skel w90" />
            <div className="skel w75" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Placeholder lines inside a card while the model reads the sources. */
export function SkeletonLines({ label }: { label: string }) {
  return (
    <div aria-busy="true">
      <div className="loading" style={{ marginTop: 0 }}>{label}</div>
      <div className="skel w90" />
      <div className="skel w75" />
      <div className="skel w90" />
      <div className="skel w60" />
    </div>
  );
}

/** Link to the exact revision the answer was built from: what Wikipedia said at that moment. */
export function revisionUrl(lang: string, revId: number) {
  return `https://${lang}.wikipedia.org/w/index.php?oldid=${revId}`;
}

export function fmtMs(ms?: number) {
  if (ms === undefined) return "";
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`;
}

const SQL_FUNCS =
  "VEC_DISTANCE_COSINE|VEC_FromText|MATCH|ROW_NUMBER|COALESCE|COUNT|MIN|MAX|AVG|SUM|ROUND|GROUP_CONCAT|CONCAT|DATE_FORMAT|LEFT|FIELD|CHAR_LENGTH";
const SQL_KEYWORDS =
  "WITH|RECURSIVE|SELECT|FROM|WHERE|JOIN|LEFT|STRAIGHT_JOIN|USING|ON|AND|OR|NOT|EXISTS|ORDER|BY|GROUP|HAVING|LIMIT|UNION|AS|DESC|IN|IS|NULL|DISTINCT|OVER|CAST|AGAINST";
// A function name directly followed by "(" first, then plain keywords.
const SQL_TOKEN = new RegExp(`\\b(${SQL_FUNCS})(?=\\()|\\b(${SQL_KEYWORDS})\\b`, "g");

/** Colour keywords and functions with React spans (no innerHTML). */
function highlightSql(sql: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let i = 0;
  for (const m of sql.matchAll(SQL_TOKEN)) {
    if (m.index > last) out.push(sql.slice(last, m.index));
    out.push(
      <span key={i++} className={m[1] ? "fn" : "kw"}>
        {m[0]}
      </span>,
    );
    last = m.index + m[0].length;
  }
  out.push(sql.slice(last));
  return out;
}

export function Hood({ title, sql, timing }: { title: string; sql: string | string[]; timing?: string }) {
  const parts = Array.isArray(sql) ? sql : [sql];
  return (
    <details className="hood">
      <summary>
        Under the hood: {title}
        {timing && <span className="timing">{timing}</span>}
      </summary>
      {parts.map((s, i) => (
        <pre className="sql" key={i}>
          {highlightSql(s.trim())}
        </pre>
      ))}
    </details>
  );
}

export interface Block {
  text: string;
  cites: { n: number; cited_text: string }[];
}

export interface StreamState {
  running: boolean;
  metas: Record<string, unknown>[];
  sources: Source[];
  blocks: Block[];
  error: string | null;
  done: { ms: number; model?: string; usage?: { input_tokens: number; output_tokens: number } } | null;
  started: number;
}

const EMPTY: StreamState = { running: false, metas: [], sources: [], blocks: [], error: null, done: null, started: 0 };

/** POST a JSON body and fold the NDJSON event stream into state. */
export function useAnswerStream(url: string) {
  const [state, setState] = useState<StreamState>(EMPTY);
  const abort = useRef<AbortController | null>(null);

  const run = useCallback(
    async (body: unknown) => {
      abort.current?.abort();
      const ctrl = new AbortController();
      abort.current = ctrl;
      setState({ ...EMPTY, running: true, started: Date.now() });
      const apply = (e: StreamEvent) =>
        setState((s) => {
          switch (e.t) {
            case "meta":
              return { ...s, metas: [...s.metas, e] };
            case "sources":
              return { ...s, sources: e.sources };
            case "text": {
              const blocks = [...s.blocks];
              const b = blocks[e.block] ?? { text: "", cites: [] };
              blocks[e.block] = { ...b, text: b.text + e.text };
              return { ...s, blocks };
            }
            case "cite": {
              const blocks = [...s.blocks];
              const b = blocks[e.block] ?? { text: "", cites: [] };
              blocks[e.block] = { ...b, cites: [...b.cites, { n: e.n, cited_text: e.cited_text }] };
              return { ...s, blocks };
            }
            case "error":
              return { ...s, error: e.message };
            case "done":
              return { ...s, done: { ms: e.ms, model: e.model, usage: e.usage } };
          }
        });
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
          signal: ctrl.signal,
        });
        if (!res.body) throw new Error(`Request failed (${res.status})`);
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let nl: number;
          while ((nl = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, nl).trim();
            buf = buf.slice(nl + 1);
            if (line) apply(JSON.parse(line) as StreamEvent);
          }
        }
      } catch (err) {
        if ((err as Error).name !== "AbortError") setState((s) => ({ ...s, error: (err as Error).message }));
      } finally {
        if (abort.current === ctrl) setState((s) => ({ ...s, running: false }));
      }
    },
    [url],
  );
  return { state, run };
}

/** Light inline formatting for model text: **bold** and *italic*. */
function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*\n]+\*\*|\*[^*\s][^*\n]*\*)/g).map((part, i) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) return <strong key={i}>{part.slice(2, -2)}</strong>;
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) return <em key={i}>{part.slice(1, -1)}</em>;
    return <Fragment key={i}>{part}</Fragment>;
  });
}

/**
 * Models often cite before the full stop ("…in 1940 [2.4]."). Move punctuation that opens the
 * next block to the end of the cited text, so it reads "…in 1940.²" instead of "…in 1940 ².".
 */
function punctuationFirst(blocks: Block[]): Block[] {
  const out = blocks.map((b) => ({ ...b }));
  for (let i = 0; i < out.length - 1; i++) {
    if (!out[i].cites.length) continue;
    const m = out[i + 1].text.match(/^[.,;:!?)]+/);
    if (!m) continue;
    out[i].text = out[i].text.trimEnd() + m[0];
    out[i + 1].text = out[i + 1].text.slice(m[0].length);
  }
  return out;
}

export function Answer({
  blocks,
  running,
  active,
  onCite,
}: {
  blocks: Block[];
  running: boolean;
  active: { n: number; cited_text: string } | null;
  onCite: (c: { n: number; cited_text: string }) => void;
}) {
  return (
    <div className="answer">
      <p>
        {punctuationFirst(blocks).map((b, i) => {
          const seen = new Set<number>();
          return (
            <Fragment key={i}>
              <span className="block">{inline(b.text)}</span>
              {b.cites.map((c, j) => {
                if (seen.has(c.n)) return null;
                seen.add(c.n);
                const isActive = active?.n === c.n && active.cited_text === c.cited_text;
                return (
                  <button
                    key={j}
                    className={`cite ${isActive ? "active" : ""}`}
                    title={c.cited_text.slice(0, 300)}
                    onClick={() => onCite(c)}
                  >
                    {c.n}
                  </button>
                );
              })}
            </Fragment>
          );
        })}
        {running && <span className="cursor" />}
      </p>
    </div>
  );
}

export function Sources({ sources, active }: { sources: Source[]; active: number | null }) {
  // Bring the cited source into view (it may be below the fold on narrow screens).
  useEffect(() => {
    if (active !== null) document.getElementById(`src-${active}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [active]);
  return (
    <div className="sources">
      {sources.map((s, i) => (
        <div key={s.n} className={`source stagger ${active === s.n ? "active" : ""}`} id={`src-${s.n}`} style={nth(i)}>
          <div className="n">{s.n}</div>
          <div>
            <div>
              <LangBadge lang={s.lang} />{" "}
              <a className="t" href={s.url} target="_blank" rel="noreferrer">
                {s.title}
              </a>
            </div>
            <div className="m">
              <a href={revisionUrl(s.lang, s.rev_id)} target="_blank" rel="noreferrer" title="The exact version the answer was built from">
                revision {s.rev_id}
              </a>{" "}
              · {s.date_modified ?? "date unknown"}
              {s.used_chars < s.total_chars * 0.95 && ` · first ${Math.round((100 * s.used_chars) / s.total_chars)}% read`}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

export function Quote({ cite, sources }: { cite: { n: number; cited_text: string } | null; sources: Source[] }) {
  if (!cite) return null;
  const s = sources.find((x) => x.n === cite.n);
  return (
    <div className="quote" key={`${cite.n}:${cite.cited_text.slice(0, 40)}`}>
      {cite.cited_text.replace(/^#+\s*/gm, "").trim()}
      {s && (
        <span className="from">
          — [{s.n}] {s.title}, {LANG_NAME[s.lang]} Wikipedia ({s.date_modified})
        </span>
      )}
    </div>
  );
}

export function Examples({ items, onPick }: { items: [string, string][]; onPick: (q: string) => void }) {
  return (
    <div className="examples">
      {items.map(([lang, q], i) => (
        <button key={q} className="chip" style={nth(i)} onClick={() => onPick(q)}>
          <span className="l">{lang}</span>
          {q}
        </button>
      ))}
    </div>
  );
}

export function StreamFooter({ state }: { state: StreamState }) {
  const retrieval = state.metas.find((m) => m.stage === "retrieval" || m.stage === "topic") as
    | { sql: string; timings: { embed_ms?: number; sql_ms: number }; embedProvider?: string }
    | undefined;
  if (!retrieval) return null;
  const t = retrieval.timings;
  const timing = [
    t.embed_ms !== undefined && `embed ${fmtMs(t.embed_ms)}`,
    `MariaDB ${fmtMs(t.sql_ms)}`,
    state.done && `Gemini ${fmtMs(state.done.ms)}`,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <>
      <Hood title="the retrieval query MariaDB ran" sql={retrieval.sql} timing={timing} />
      {state.done?.usage && (
        <p className="muted" style={{ marginTop: 8 }}>
          {state.done.model} · {state.done.usage.input_tokens.toLocaleString()} tokens in, {state.done.usage.output_tokens.toLocaleString()} out
        </p>
      )}
    </>
  );
}
