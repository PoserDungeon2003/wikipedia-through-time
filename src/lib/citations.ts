/**
 * Turns streamed model text with inline passage ids ("…in 1940.[2.4][1.1] Then…") into text and
 * citation events. Each passage id is "source.passage"; the passage text becomes the citation's
 * quote. Ids the prompt never contained are dropped, so a citation always points at real text.
 *
 * Text after a run of citations starts a new block, so the browser can place each citation
 * marker exactly where the model put it.
 */
export type CitationEvent =
  | { t: "text"; block: number; text: string }
  | { t: "cite"; block: number; n: number; cited_text: string };

// "[2.4]", "[2.4, 3.1]" or "[2.4; 3.1]".
const MARKER = /^\[(\d+\.\d+(?:\s*[,;]\s*\d+\.\d+)*)\]/;
// A garbled marker such as "[1.,7]": digits with dots/commas in brackets. Its valid ids are kept
// and the rest is hidden, instead of showing the reader stray brackets.
const GARBLED = /^\[(?=[^\]]*\d)(?=[^\]]*[.,])[\d.,;\s]+\]/;
// What an unfinished marker can look like at the end of a chunk.
const PARTIAL = /^\[[\d.,;\s]*$/;

export class CitationParser {
  private buf = "";
  private block = 0;
  private afterCite = false;
  private pendingSpace = "";
  private passages: Map<string, string>;
  private emit: (e: CitationEvent) => void;

  constructor(passages: Map<string, string>, emit: (e: CitationEvent) => void) {
    this.passages = passages;
    this.emit = emit;
  }

  push(chunk: string): void {
    this.buf += chunk;
    for (;;) {
      const open = this.buf.indexOf("[");
      if (open === -1) {
        this.text(this.buf);
        this.buf = "";
        return;
      }
      this.text(this.buf.slice(0, open));
      const rest = this.buf.slice(open);
      const m = rest.match(MARKER);
      if (m) {
        for (const id of m[1].split(/\s*[,;]\s*/)) this.cite(id);
        this.buf = rest.slice(m[0].length);
        continue;
      }
      const g = rest.match(GARBLED);
      if (g) {
        for (const id of g[0].match(/\d+\.\d+/g) ?? []) this.cite(id);
        this.buf = rest.slice(g[0].length).replace(/^\s+(?=\[)/, "");
        continue;
      }
      if (PARTIAL.test(rest) && rest.length < 40) {
        this.buf = rest; // wait for the rest of the marker
        return;
      }
      this.text("[");
      this.buf = rest.slice(1);
    }
  }

  /** Call when the stream ends. */
  flush(): void {
    this.text(this.buf);
    this.buf = "";
  }

  private text(s: string): void {
    if (!s) return;
    if (this.afterCite) {
      // Spaces between two markers belong to neither sentence.
      if (!s.trim()) {
        this.pendingSpace += s;
        return;
      }
      this.block++;
      this.afterCite = false;
      // Keep one separator: the text's own leading space, or else the one held back.
      if (!/^\s/.test(s)) s = this.pendingSpace + s;
      this.pendingSpace = "";
    }
    this.emit({ t: "text", block: this.block, text: s });
  }

  private cite(id: string): void {
    const passage = this.passages.get(id);
    if (passage === undefined) return;
    this.emit({ t: "cite", block: this.block, n: Number(id.split(".")[0]), cited_text: passage });
    this.afterCite = true;
  }
}
