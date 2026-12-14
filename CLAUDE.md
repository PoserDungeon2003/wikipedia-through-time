# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Current state

There is no code here yet. The only file is `wikipeadia-through-time.pdf` (note the misspelling in the filename), an export of the Junction hackathon challenge page "Wikipedia Through Time" by MariaDB. There is no build system, package manager, tests, or git repo yet. When code is added, update this file with the real build/run/test commands and the architecture.

## What the project is meant to be

A tool for Wikipedia readers and/or editors, with **MariaDB at the core of the stack**. The challenge has three tracks:

- **RAG track:** use MariaDB's native vector search (`VECTOR` type and vector indexes) for retrieval-augmented Q&A over Wikipedia that gives grounded answers with source citations. Example: a research assistant for the history of Finland.
- **SVT track (advanced):** use MariaDB system-versioned tables (`WITH SYSTEM VERSIONING`, `FOR SYSTEM_TIME AS OF ...`) to query how articles change over time: what an article said on a given date, edit wars, how the account of a historical event was rewritten, edit-history analytics.
- **Both:** for example, "what did Wikipedia say about this in 2015, and what has changed since?" SVT, or SVT and RAG combined, earns recognition for extra technical ambition.

Ideas the organizers called out: source-grounded Q&A, fact-checking, finding gaps and weak spots in coverage, comparing the same article across languages, point-in-time views, visualizing changes, detecting edit wars or bias. They also point out that an LLM's world view can differ from Wikipedia's neutral point of view (NPOV), so answers should stay grounded in the retrieved article text, not the model's prior knowledge.

## Data and constraints

- The datasets are articles from Finnish Wikipedia on the history of Finland, in three sizes (small, medium, large). Prototype on small, then show the tool scales to large; scalability is judged.
- **The articles are in Finnish.** Use a multilingual embedding model for the RAG track. The UI and answers can be in another language.
- Any LLM, embedding model, or frontend framework is allowed. MariaDB must be the database.

Starter repos (check these for schemas, loaders, and example queries before designing your own):
- https://github.com/MariaDB/mariadb-wikipedia-datasets
- https://github.com/MariaDB/mariadb-vector-wikipedia-rag
- https://github.com/MariaDB/mariadb-system-versioning-wikipedia

## Judging (20% each)

1. Effective and creative use of MariaDB (RAG and/or SVT)
2. Implementation: technical execution and scalability across the datasets
3. Usefulness for Wikipedia readers or editors
4. Design and demo quality
5. Originality

Since demo quality is a fifth of the score, a polished end-to-end demo path matters more than covering many features.
