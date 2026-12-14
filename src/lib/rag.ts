import { ApiError, GoogleGenAI, ThinkingLevel, type GenerateContentResponse } from "@google/genai";
import { CitationParser } from "./citations";
import type { FullArticle } from "./search";

export const MODEL = process.env.GEMINI_MODEL ?? "gemini-3.8-flash";
// Tried in order when the main model is overloaded (503) or rate-limited (429) before any text is out.
const FALLBACK_MODELS = (process.env.GEMINI_FALLBACK_MODELS ?? "gemini-3.5-flash-lite,gemini-3.1-flash-lite")
  .split(",")
  .map((m) => m.trim())
  .filter(Boolean);
const RETRYABLE = new Set([429, 500, 503, 504]);
// Under heavy load Gemini can take 50 s+ to start. Give each model this long to produce its first
// text, and the whole answer this long, so it fits in Vercel's 60 s function limit.
const FIRST_TEXT_MS = 15_000;
const TOTAL_MS = 55_000;

let client: GoogleGenAI | undefined;
function gemini(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      "Answers need a Gemini API key: set GEMINI_API_KEY on the server. Search and coverage gaps work without it.",
    );
  }
  // A short retry budget per model: answers must finish within Vercel's 60 s function limit.
  client ??= new GoogleGenAI({ apiKey, httpOptions: { retryOptions: { attempts: 2, initialDelay: 1, maxDelay: 3 } } });
  return client;
}

/** A source as the browser shows it: numbered from 1, in the order the model saw them. */
export interface Source {
  n: number;
  lang: string;
  page_id: number;
  wikidata_id: string | null;
  title: string;
  url: string;
  date_modified: string | null;
  rev_id: number;
  used_chars: number;
  total_chars: number;
}

/** What the server streams to the browser, one JSON object per line. */
export type StreamEvent =
  | { t: "meta"; [k: string]: unknown }
  | { t: "sources"; sources: Source[] }
  | { t: "text"; block: number; text: string }
  | { t: "cite"; block: number; n: number; cited_text: string }
  | { t: "error"; message: string }
  | { t: "done"; usage?: { input_tokens: number; output_tokens: number }; model?: string; ms: number };

export interface Context {
  /** The sources as prompt text, every paragraph labelled with its id "[source.passage]". */
  text: string;
  sources: Source[];
  /** Passage id ("2.4") → passage text, to resolve the model's citations. */
  passages: Map<string, string>;
}

/**
 * Number the articles and their paragraphs for the prompt. The model cites passage ids, which
 * map back to the exact paragraph, so every citation is checkable. Articles are cut at maxChars
 * (whole paragraphs) to bound the prompt.
 */
export function buildContext(arts: FullArticle[], maxChars: number): Context {
  const sources: Source[] = [];
  const passages = new Map<string, string>();
  const parts: string[] = [];
  arts.forEach((a, i) => {
    const n = i + 1;
    const lines: string[] = [];
    let used = 0;
    let p = 0;
    for (const para of paragraphs(a.text)) {
      if (used + para.length > maxChars && p > 0) break;
      p++;
      passages.set(`${n}.${p}`, para);
      lines.push(`[${n}.${p}] ${para}`);
      used += para.length;
    }
    parts.push(
      `<source n="${n}" title="${a.title.replace(/"/g, "'")}" edition="${langName(a.lang)} Wikipedia" revision="${a.rev_id}" date="${a.date_modified ?? "unknown"}">\n${lines.join("\n\n")}\n</source>`,
    );
    sources.push({
      n,
      lang: a.lang,
      page_id: a.page_id,
      wikidata_id: a.wikidata_id,
      title: a.title,
      url: a.url,
      date_modified: a.date_modified,
      rev_id: a.rev_id,
      used_chars: used,
      total_chars: a.text.length,
    });
  });
  return { text: parts.join("\n\n"), sources, passages };
}

/** Split Markdown into paragraphs; glue short lines (headings, list items) to what follows. */
function paragraphs(text: string): string[] {
  const raw = text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  const out: string[] = [];
  let buf = "";
  for (const p of raw) {
    buf = buf ? `${buf}\n${p}` : p;
    if (buf.length >= 200) {
      out.push(buf);
      buf = "";
    }
  }
  if (buf) out.push(buf);
  return out;
}

export function langName(lang: string): string {
  return { fi: "Finnish", sv: "Swedish", en: "English" }[lang] ?? lang;
}

// Finish reasons that mean the answer was withheld or cut, with what to tell the reader.
const STOPPED: Record<string, string> = {
  SAFETY: "Gemini stopped this answer for safety reasons.",
  PROHIBITED_CONTENT: "Gemini declined to answer this request.",
  BLOCKLIST: "Gemini declined to answer this request.",
  SPII: "Gemini stopped because the answer would contain sensitive personal information.",
  RECITATION: "Gemini stopped because the answer quoted too much text verbatim.",
  MAX_TOKENS: "The answer was cut off at the length limit.",
};

/** Stream one grounded answer; citations are resolved from passage ids as the text arrives. */
export async function streamAnswer(opts: {
  system: string;
  context: Context;
  prompt: string;
  thinking?: "low" | "medium";
  send: (e: StreamEvent) => void;
}): Promise<void> {
  const ai = gemini();
  const t = performance.now();
  let started = false;
  const parser = new CitationParser(opts.context.passages, (e) => {
    started = true;
    opts.send(e);
  });

  let last: GenerateContentResponse | undefined;
  let model = MODEL;
  const models = [MODEL, ...FALLBACK_MODELS];
  for (const [i, candidate] of models.entries()) {
    model = candidate;
    const isLast = i === models.length - 1;
    const remaining = TOTAL_MS - (performance.now() - t);
    const abort = new AbortController();
    // The last model may use all the time left; the others only their first-text window.
    let timer = setTimeout(() => abort.abort(), isLast ? remaining : Math.min(FIRST_TEXT_MS, remaining));
    try {
      const stream = await ai.models.generateContentStream({
        model,
        contents: [{ role: "user", parts: [{ text: `${opts.context.text}\n\n${opts.prompt}` }] }],
        config: {
          systemInstruction: opts.system,
          maxOutputTokens: 8192,
          thinkingConfig: { thinkingLevel: opts.thinking === "medium" ? ThinkingLevel.MEDIUM : ThinkingLevel.LOW },
          abortSignal: abort.signal,
        },
      });
      for await (const chunk of stream) {
        last = chunk;
        if (chunk.promptFeedback?.blockReason) {
          opts.send({ t: "error", message: `Gemini declined this request (${chunk.promptFeedback.blockReason}).` });
          break;
        }
        const text = chunk.text;
        if (text) {
          // Once text flows, the first-text deadline no longer applies (only the total does).
          if (!started && !isLast) {
            clearTimeout(timer);
            timer = setTimeout(() => abort.abort(), Math.max(TOTAL_MS - (performance.now() - t), 1_000));
          }
          parser.push(text);
        }
      }
      clearTimeout(timer);
      break;
    } catch (err) {
      clearTimeout(timer);
      const timedOut = abort.signal.aborted;
      if (timedOut && started) throw new Error("Gemini took too long to finish this answer — the part above is incomplete.");
      if (err instanceof ApiError && err.status === 404) {
        throw new Error(`Gemini model "${model}" was not found — check GEMINI_MODEL and GEMINI_FALLBACK_MODELS.`);
      }
      // Switch models only if nothing reached the reader yet, so an answer is never spliced.
      const retryable = timedOut || (err instanceof ApiError && RETRYABLE.has(err.status));
      if (!retryable || started) throw err;
      if (isLast) throw new Error("Gemini is overloaded right now (every model was tried) — please try again in a minute.");
      opts.send({ t: "meta", stage: "fallback", from: model, reason: timedOut ? "slow" : (err as ApiError).status });
    }
  }
  parser.flush();

  const reason = last?.candidates?.[0]?.finishReason;
  if (reason && STOPPED[reason]) opts.send({ t: "error", message: STOPPED[reason] });
  const usage = last?.usageMetadata;
  opts.send({
    t: "done",
    model: last?.modelVersion ?? model,
    usage: usage ? { input_tokens: usage.promptTokenCount ?? 0, output_tokens: usage.candidatesTokenCount ?? 0 } : undefined,
    ms: Math.round(performance.now() - t),
  });
}

/** An HTTP response that streams StreamEvents as NDJSON. */
export function ndjson(run: (send: (e: StreamEvent) => void) => Promise<void>): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream({
    async start(controller) {
      const send = (e: StreamEvent) => controller.enqueue(encoder.encode(JSON.stringify(e) + "\n"));
      try {
        await run(send);
      } catch (err) {
        send({ t: "error", message: describeError(err) });
      } finally {
        controller.close();
      }
    },
  });
  return new Response(body, {
    headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" },
  });
}

export function describeError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 400 && /api key/i.test(err.message)) return "The Gemini API key is invalid (GEMINI_API_KEY).";
    if (err.status === 401 || err.status === 403) return "The Gemini API key was rejected (GEMINI_API_KEY).";
    if (err.status === 429) return "Gemini rate limit or quota reached — try again in a moment.";
    return `Gemini API error ${err.status}: ${err.message.slice(0, 300)}`;
  }
  if (err instanceof Error) return err.message;
  return String(err);
}
