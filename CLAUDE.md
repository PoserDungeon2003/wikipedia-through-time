# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A RAG demo for the MariaDB "Wikipedia Through Time" hackathon challenge (brief: `wikipeadia-through-time.pdf`, note the misspelled filename). A Next.js app (deployed on Vercel) over MariaDB's dataset S: 29,460 History of Finland articles in fi/sv/en with one bge-m3 vector each. Features: Ask (cited answers), semantic/hybrid/keyword search, fact-check, cross-language comparison, coverage gaps. The SVT (system-versioned tables) track is not implemented.

## Commands

```bash
./scripts/download-data.sh                   # dataset S into data/ (gitignored)
docker compose up -d --wait mariadb ollama   # MariaDB 12.x on :3307 (wikirag/wikirag), Ollama on :11434
docker compose run --rm ollama-pull          # pull bge-m3 once
docker compose run --rm --build loader       # load data/ into MariaDB (INSERT IGNORE, safe to rerun)
npm run dev                                  # http://localhost:3000
npm run build                                # what Vercel runs; also type-checks
npx tsc --noEmit                             # type-check only
npm test                                     # citation-parser unit test
node scripts/evaluate.mjs [--misses] [--kw=0.15] [--hybrid-only] [http://host]   # retrieval eval, needs a running server
```

Services always run in Docker, never on the host. `npm test` covers the citation parser; `scripts/evaluate.mjs` (37 questions, hit@k/MRR) is the regression check for retrieval changes. Baseline: vector 57/76/86% hit@1/5/10, hybrid 43/81/92%.

## Architecture

- `src/lib/db.ts`: mariadb pool (global, reused across invocations). `initSql` sets `mhnsw_ef_search=80`. Config is `DATABASE_URL` or `DB_*`.
- `src/lib/embed.ts`: question embedding. It **must** be bge-m3 (1024 dimensions), the model that made the stored vectors. Providers: ollama, openai-compatible, huggingface.
- `src/lib/search.ts`: all retrieval SQL (vector, keyword, weighted-RRF hybrid, category via recursive CTE).
- `src/lib/gaps.ts`: neighbourhood-by-topic and category coverage queries.
- `src/lib/rag.ts`: numbers each article's paragraphs as passage ids (`[2.4]` = source 2, paragraph 4), calls Gemini (`@google/genai`, `GEMINI_MODEL`, default `gemini-3.8-flash`) with `generateContentStream`, and streams NDJSON events (`meta`, `sources`, `text`, `cite`, `error`, `done`).
- `src/lib/citations.ts`: streaming parser that turns inline passage ids into `cite` events (handles markers split across chunks; drops unknown ids). Covered by `npm test`.
- `src/lib/prompts.ts`: grounding prompts. Answers must come from the sources only (the NPOV concern in the brief).
- `src/app/api/*`: thin route handlers. `src/components/*`: client UI; `shared.tsx` has the stream hook and citation rendering.

## Gotchas (learned the hard way)

- Keep the vector search in a derived table: `SELECT … FROM (SELECT … FROM article_vector ORDER BY VEC_DISTANCE_COSINE(embedding, VEC_FromText(?)) LIMIT n) v JOIN article …`. A flat join defeats the HNSW index.
- In the loader, insert vectors with `VEC_FromText('[...]')`. Raw float32 bytes through pymysql were stored as all-zero vectors.
- Category queries: start from `cats` with `STRAIGHT_JOIN`, or the optimizer scans the whole `article` table.
- Use `article.text_chars` (stored generated column) for lengths, never `CHAR_LENGTH(text)` in queries.
- Ollama: embed questions with `num_ctx` 1024. Changing `num_ctx` between calls reloads the model (slow). `OLLAMA_KEEP_ALIVE=-1` keeps it loaded.
- Hybrid keyword weight 0.15 was tuned with the eval script. Equal-weight RRF made results worse (FULLTEXT has no Finnish stemming).
- `/api/stats` must stay `force-dynamic`: the database is not reachable during the Vercel build.
