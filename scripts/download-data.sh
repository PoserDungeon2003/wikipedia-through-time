#!/usr/bin/env bash
# Download MariaDB's dataset S (articles, categories, ready-made bge-m3 vectors; ~150 MB) into data/.
set -euo pipefail
cd "$(dirname "$0")/../data"
REL=https://github.com/MariaDB/mariadb-wikipedia-datasets/releases/download/s-2026-10
for f in article-categories-fi.tsv category-links-fi.tsv \
         articles-fi.parquet articles-sv.parquet articles-en.parquet \
         vectors-bge-m3-fi.parquet vectors-bge-m3-sv.parquet vectors-bge-m3-en.parquet SHA256SUMS; do
  [ -s "$f" ] || curl -fL --retry 3 -o "$f" "$REL/$f"
done
grep -v README SHA256SUMS | shasum -a 256 -c -
