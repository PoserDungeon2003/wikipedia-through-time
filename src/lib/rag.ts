import Anthropic from "@anthropic-ai/sdk";
import type { FullArticle } from "./search";

export const MODEL = process.env.ANTHROPIC_MODEL ?? "claude-opus-5-5";

let client: Anthropic | undefined;
function anthropic(): Anthropic {
  client ??= new Anthropic();
  return client;
}

/** A source as the browser shows it: numbered from 1, in the order Claude saw them. */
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

/**
 * Turn whole articles into search_result blocks. Each paragraph is its own text block: a
 * citation points at whole blocks, so paragraphs make citations short and checkable.
 * Articles are cut at maxChars (whole paragraphs) to bound the prompt.
 */
export function toSearchResults(
  arts: FullArticle[],
  maxChars: number,
): { blocks: Anthropic.SearchResultBlockParam[]; sources: Source[] } {
  const blocks: Anthropic.SearchResultBlockParam[] = [];
  const sources: Source[] = [];
  arts.forEach((a, i) => {
    const paras = paragraphs(a.text);
    const content: Anthropic.TextBlockParam[] = [];
    let used = 0;
    for (const p of paras) {
      if (used + p.length > maxChars && content.length) break;
      content.push({ type: "text", text: p });
      used += p.length;
    }
    blocks.push({
      type: "search_result",
      source: a.url,
      title: `[${i + 1}] ${a.title} — ${langName(a.lang)} Wikipedia, revision ${a.rev_id} (${a.date_modified ?? "date unknown"})`,
      content,
      citations: { enabled: true },
    });
    sources.push({
      n: i + 1,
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
  return { blocks, sources };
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

/**
 * Stream one grounded answer. Text and citations are forwarded as they arrive; a citation's
 * search_result_index maps back to the numbered source.
 */
export async function streamAnswer(opts: {
  system: string;
  results: Anthropic.SearchResultBlockParam[];
  prompt: string;
  effort?: "low" | "medium" | "high";
  send: (e: StreamEvent) => void;
}): Promise<void> {
  if (!process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_AUTH_TOKEN) {
    throw new Error("Answers need a Claude API key: set ANTHROPIC_API_KEY on the server. Search and coverage gaps work without it.");
  }
  const t = performance.now();
  // Claude Opus 5.5 can decline a request in a policy category; "default" fallbacks let the API
  // retry on a suitable model inside the same call instead of returning a bare refusal.
  const stream = anthropic().beta.messages.stream({
    model: MODEL,
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: opts.effort ?? "low" },
    system: opts.system,
    messages: [{ role: "user", content: [...opts.results, { type: "text", text: opts.prompt }] }],
  });

  // Text blocks are numbered in the order they appear, so the browser can attach citations.
  const blockMap = new Map<number, number>();
  for await (const ev of stream) {
    if (ev.type === "content_block_start" && ev.content_block.type === "text") {
      blockMap.set(ev.index, blockMap.size);
      if (ev.content_block.text) opts.send({ t: "text", block: blockMap.get(ev.index)!, text: ev.content_block.text });
    } else if (ev.type === "content_block_delta") {
      const block = blockMap.get(ev.index);
      if (block === undefined) continue;
      if (ev.delta.type === "text_delta") {
        opts.send({ t: "text", block, text: ev.delta.text });
      } else if (ev.delta.type === "citations_delta" && ev.delta.citation.type === "search_result_location") {
        const c = ev.delta.citation;
        opts.send({ t: "cite", block, n: c.search_result_index + 1, cited_text: c.cited_text });
      }
    }
  }
  const final = await stream.finalMessage();
  if (final.stop_reason === "refusal") {
    opts.send({ t: "error", message: "The model declined to answer this request." });
  }
  opts.send({
    t: "done",
    model: final.model,
    usage: { input_tokens: final.usage.input_tokens, output_tokens: final.usage.output_tokens },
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
  if (err instanceof Anthropic.AuthenticationError) return "Claude API key is missing or invalid (ANTHROPIC_API_KEY).";
  if (err instanceof Anthropic.RateLimitError) return "Claude API rate limit reached — try again in a moment.";
  if (err instanceof Anthropic.APIError) return `Claude API error ${err.status ?? ""}: ${err.message}`;
  if (err instanceof Error) return err.message;
  return String(err);
}
