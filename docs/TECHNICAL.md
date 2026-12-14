# Wikipedia Through Time: technical details

[← Project overview](../README.md)

Ask questions about the history of Finland and get answers that come **only from Wikipedia**, with every
sentence cited down to the exact article revision. Retrieval is done in MariaDB: native `VECTOR` search
and `FULLTEXT` search, fused in one SQL statement.

Built for the MariaDB *Wikipedia Through Time* challenge (Junction), RAG track, on MariaDB's dataset S:
29,460 articles (19,285 Finnish, 4,921 Swedish, 5,254 English) with one bge-m3 vector each.

## What it does

| Tool | For | What happens |
|---|---|---|
| **Ask** | readers | Hybrid retrieval in MariaDB → Gemini answers from the top 6 articles only. Each sentence carries citation numbers; click one to see the quoted passage and open the exact revision it came from. Ask in English and get answers drawn from Finnish articles. |
| **Semantic search** | readers | Search by meaning in any of the three languages. Switch between *Semantic*, *Hybrid* and *Keyword* to see what plain full-text search misses. Filter by language or by a category and all its subcategories. Each result lists its other language versions. |
| **Fact-check** | readers, editors | Paste a claim; get a verdict (supported, partly supported, contradicted, or not in the sources) with the confirming or conflicting passages quoted. The model is told not to use its own knowledge, so the verdict reflects Wikipedia's neutral-point-of-view account, not the LLM's. |
| **Compare languages** | readers, editors | The fi, sv and en articles on one topic are written by different communities. Gemini lists what only one edition says, where they disagree, and differences in framing, all cited. |
| **Coverage gaps** | editors | Describe a theme: MariaDB finds related topics by meaning and shows which languages have no article or only a stub. For any category, it shows coverage per language and a to-do list of the longest Finnish articles that have no English or Swedish version. |

Every view has an **Under the hood** panel with the SQL MariaDB ran and how long the embedding,
the SQL and the answer took.

## Screenshots

### Ask: cited answers from the Finnish, Swedish and English articles

The question is in English, and most of the answer comes from Finnish articles. Click a citation to see the
quoted paragraph and a link to the exact revision it came from.

![Ask: a cited answer about the Karelia question, with one quoted passage open and the source list](screenshots/ask.png)

### Semantic search: results by meaning, with the SQL that found them

Each hit lists its versions in the other languages. The open *Under the hood* panel shows the HNSW vector
query and how long the embedding and the SQL took.

![Semantic search for the treaty that ended the Winter War, with the SQL panel open](screenshots/search.png)

### Fact-check: a verdict based on Wikipedia, not on the model's own knowledge

![Fact-check of the claim that Mannerheim was Finland's first president: CONTRADICTED, with cited passages](screenshots/factcheck.png)

### Compare languages: how the fi, sv and en editions differ

The articles are matched across languages by Wikidata ID. Gemini lists what only one edition says, where the
editions disagree (here, the death tolls) and how their framing differs. Every point is cited.

![Comparison of the Finnish, Swedish and English articles on the Finnish Civil War](screenshots/compare.png)

### Coverage gaps: what is missing in each language

Shows related topics that have no article or only a stub in some language, and the coverage of each language
across a category tree.

![Coverage gaps around women's suffrage in Finland, and per-language coverage of a category](screenshots/gaps.png)

## How MariaDB is used

- **`VECTOR(1024)` with an HNSW index** (`M=16`, `DISTANCE=cosine`, `mhnsw_ef_search=80`). The
  vector search stands alone in a derived table (`ORDER BY VEC_DISTANCE_COSINE(...) LIMIT n` on
  `article_vector`), the shape in which MariaDB uses the index. The join to `article` comes after.
- **Hybrid search in one statement:** CTEs rank the vector top 50 and the `MATCH … AGAINST` top 50
  with `ROW_NUMBER()`, then weighted Reciprocal Rank Fusion: `1/(60+vector rank) + 0.15/(60+keyword rank)`.
- **Recursive CTEs** walk the category tree, so filters and coverage reports cover a category and
  everything under it. `STRAIGHT_JOIN` makes the coverage query start from the category, which
  took it from ~430–690 ms to under 25 ms.
- **`wikidata_id` joins** tie the three language editions of a topic together for comparison and
  gap detection. A stored generated column `text_chars` keeps length and stub queries off the text.

### Measured retrieval quality

The 37 test questions from MariaDB's starter repo (13 English, 11 Swedish, 13 Finnish). A hit means
the expected article, in any language, is in the top k. Run with `node scripts/evaluate.mjs`.

| Mode | hit@1 | hit@5 | hit@10 | MRR |
|---|---|---|---|---|
| Semantic (vector) | 57% | 76% | 86% | 0.65 |
| Keyword (`FULLTEXT`) | 11% | 16% | 38% | 0.15 |
| **Hybrid**, keyword weight 0.15 (used by Ask) | 43% | **81%** | **92%** | 0.57 |
| Hybrid, equal weights (plain RRF) | 35% | 73% | 84% | 0.49 |

Plain RRF hurt: `FULLTEXT` has no Finnish stemming and cannot match across languages. A low keyword
weight keeps its help with names and exact terms. Ask reads the top 6 articles, so hit@5 and hit@10
matter most there. Search defaults to vector, which has the best hit@1.

## Architecture

```
Browser ──► Next.js on Vercel (app router, Node runtime)
              │  /api/search /api/gaps            /api/ask /api/factcheck /api/compare
              │        │                                   │
              │        ▼                                   ▼
              │  bge-m3 (question embedding)        Gemini (gemini-3.8-flash), sources with
              │        │                            numbered passages, cited inline, streamed as NDJSON
              ▼        ▼
            MariaDB 11.7+: article (FULLTEXT) · article_vector (VECTOR + HNSW) · category tree
```

- `src/lib/search.ts`: the vector, keyword and hybrid SQL, and language-version lookups
- `src/lib/gaps.ts`: semantic-neighbourhood and category-coverage queries
- `src/lib/rag.ts`: articles → numbered passages (`[2.4]` = source 2, paragraph 4), Gemini
  streaming, error handling
- `src/lib/citations.ts`: turns the passage ids Gemini writes into citations as the text streams;
  ids that were not in the prompt are dropped, so every citation points at real text (`npm test`)
- `src/lib/prompts.ts`: grounding rules for Ask, Fact-check and Compare
- `src/lib/embed.ts`: bge-m3 via Ollama, any OpenAI-compatible endpoint, or Hugging Face
- `loader/`, `db/schema.sql`, `docker-compose.yml`: the database and how it is loaded

## Run it locally

Needs Docker and Node 20.9+.

```bash
./scripts/download-data.sh                   # dataset S into data/ (~150 MB, checksummed)
docker compose up -d --wait mariadb ollama   # MariaDB on :3307, Ollama on :11434
docker compose run --rm ollama-pull          # bge-m3, once (~1.2 GB)
docker compose run --rm --build loader       # load articles, categories, vectors (~3 min)
cp .env.example .env.local                   # add GEMINI_API_KEY for Ask/Fact-check/Compare
npm install && npm run dev                   # http://localhost:3000
```

Search and coverage gaps work without a Gemini key.

## Deploy to Vercel

The app is a standard Next.js project; Vercel needs three things reachable from the internet:

1. **MariaDB 11.7+ with the data loaded.** For example, run this repo's `docker compose`
   (`mariadb` service, with a strong password) on any VM, then run the loader against it. Set
   `DATABASE_URL` (or `DB_HOST`/`DB_PORT`/`DB_USER`/`DB_PASSWORD`/`DB_NAME`) and `DB_SSL=true` if the
   connection uses TLS.
2. **bge-m3 for question embeddings.** Use the same model the vectors were made with. Either
   `EMBEDDING_PROVIDER=openai` with a hosted bge-m3 (`EMBEDDING_BASE_URL`, `EMBEDDING_API_KEY`), or
   `EMBEDDING_PROVIDER=huggingface` with `HF_TOKEN`, or `EMBEDDING_PROVIDER=ollama` with an
   `OLLAMA_URL` that only your app can reach.
3. **`GEMINI_API_KEY`** (from [Google AI Studio](https://aistudio.google.com/apikey)); optionally `GEMINI_MODEL`.

Then run `vercel deploy`, or import the repository in the Vercel dashboard and add the variables
above. Routes that stream answers allow up to 60 s (`maxDuration`), the most a temporary or Hobby deployment accepts.

## Data and licence

Article text: Wikipedia contributors via FineWiki (August 2025 snapshot), prepared by MariaDB as
[dataset S](https://github.com/MariaDB/mariadb-wikipedia-datasets),
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Retrieval approach and test
questions adapted from [mariadb-vector-wikipedia-rag](https://github.com/MariaDB/mariadb-vector-wikipedia-rag).
