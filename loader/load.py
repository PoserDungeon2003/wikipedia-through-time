"""Load dataset S (articles, categories, ready-made bge-m3 vectors) from /data into MariaDB.

Runs inside Docker:  docker compose run --rm loader
Safe to run again: rows already present are skipped (INSERT IGNORE).
"""
import csv, json, os, time
import pymysql
import pyarrow.parquet as pq

DATA = "/data"
BATCH = 500

con = pymysql.connect(host=os.environ["DB_HOST"], port=int(os.environ["DB_PORT"]),
                      user=os.environ["DB_USER"], password=os.environ["DB_PASSWORD"],
                      database=os.environ["DB_NAME"], charset="utf8mb4", autocommit=False)
cur = con.cursor()


def insert(sql, rows):
    for i in range(0, len(rows), BATCH):
        cur.executemany(sql, rows[i:i + BATCH])
        con.commit()


def count(table):
    cur.execute(f"SELECT lang, COUNT(*) FROM {table} GROUP BY lang")
    return dict(cur.fetchall())


# 1. Articles
for lang in ("fi", "sv", "en"):
    t = time.time()
    rows = [(r["lang"], r["page_id"], r["rev_id"], r["wikidata_id"], r["title"], r["url"],
             r["date_modified"], r["text"])
            for r in pq.read_table(f"{DATA}/articles-{lang}.parquet").to_pylist()]
    insert("""INSERT IGNORE INTO article
              (lang, page_id, rev_id, wikidata_id, title, url, date_modified, text)
              VALUES (%s, %s, %s, %s, %s, %s, %s, %s)""", rows)
    print(f"articles-{lang}: {len(rows)} rows, {time.time() - t:.0f} s")
print("Articles:", count("article"))

# 2. Category tree, Finnish article categories, inherited by sv/en articles on the same topic
with open(f"{DATA}/category-links-fi.tsv", encoding="utf-8") as f:
    insert("INSERT IGNORE INTO category_link (parent, child) VALUES (%s, %s)",
           [(r["parent"], r["child"]) for r in csv.DictReader(f, delimiter="\t")])
cur.execute("SELECT page_id FROM article WHERE lang = 'fi'")
finnish = {p for (p,) in cur.fetchall()}
with open(f"{DATA}/article-categories-fi.tsv", encoding="utf-8") as f:
    insert("INSERT IGNORE INTO article_category (lang, page_id, category) VALUES ('fi', %s, %s)",
           [(int(r["page_id"]), r["category"]) for r in csv.DictReader(f, delimiter="\t")
            if int(r["page_id"]) in finnish])
cur.execute("""INSERT IGNORE INTO article_category (lang, page_id, category)
               SELECT other.lang, other.page_id, c.category
               FROM article_category c
               JOIN article fi    ON fi.lang = 'fi' AND fi.page_id = c.page_id
               JOIN article other ON other.wikidata_id = fi.wikidata_id AND other.lang <> 'fi'
               WHERE c.lang = 'fi'""")
con.commit()
print("Article-category pairs:", count("article_category"))

# 3. Vectors, sent as text ('[0.1,0.2,...]') through VEC_FromText(). Sending the raw float32
#    bytes through pymysql stored all-zero vectors (its _binary'' escaping does not survive).
for lang in ("fi", "sv", "en"):
    t = time.time()
    table = pq.read_table(f"{DATA}/vectors-bge-m3-{lang}.parquet")
    rows = [(r["lang"], r["page_id"], r["model"], r["truncated"],
             json.dumps(r["embedding"]))
            for r in table.to_pylist()]
    insert("""INSERT IGNORE INTO article_vector (lang, page_id, model, truncated, embedding)
              VALUES (%s, %s, %s, %s, VEC_FromText(%s))""", rows)
    print(f"vectors-{lang}: {len(rows)} rows, {time.time() - t:.0f} s")
print("Vectors:", count("article_vector"))
con.close()
