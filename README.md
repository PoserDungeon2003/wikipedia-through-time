# Wikipedia Through Time

**An AI assistant that answers questions about Finnish history using Wikipedia, and cites the exact
source for every sentence.**

Most AI chatbots answer from memory and can make things up. This one answers **only from Wikipedia
articles**, and every sentence links to the paragraph it came from. Readers can check each claim
themselves.

Built for the MariaDB *Wikipedia Through Time* hackathon challenge at Junction.

![The Ask view: an English question answered from Wikipedia articles, with clickable citations](docs/screenshots/ask.png)

## What it can do

- **Answer questions with sources.** Ask in English; the answer can draw on Finnish, Swedish and
  English articles. Click any citation to read the original passage.
- **Search by meaning, not just keywords.** "Treaty that ended the Winter War" finds the right
  article even when it is written in Finnish and uses none of those words.
- **Fact-check a claim.** Paste a statement and get a verdict (supported, partly supported,
  contradicted or not found), with the passages that show why.
- **Compare languages.** The Finnish, Swedish and English articles on a topic are written by
  different communities. The app shows where they disagree, for example on death tolls.
- **Find missing articles.** It shows Wikipedia editors which topics have no article, or only a very
  short one, in each language.

| Fact-check | Compare languages |
|---|---|
| ![Fact-check: "Mannerheim was Finland's first president" is marked contradicted](docs/screenshots/factcheck.png) | ![The Finnish, Swedish and English articles on the Finnish Civil War compared](docs/screenshots/compare.png) |

## Built with

Next.js and React with TypeScript, MariaDB vector search, Google Gemini, Docker, deployable on Vercel.
The data is 29,460 Wikipedia articles in three languages.

## What I'm proud of

- **Measured search quality.** I tested search against 37 benchmark questions. Combining meaning-based
  and keyword search finds the right article in the top 10 results **92% of the time**, up from 86%
  with meaning-based search alone.
- **Trustworthy citations.** The app checks every citation the AI writes and removes any that point
  to text the AI was never given, so every citation leads to a real passage.
- **Fast database queries.** I found a slow report query and rewrote it, making it **about 30 times
  faster** (from around half a second to under 25 ms).
- **Handles outages.** If the main AI model is overloaded, the app switches to a backup model
  automatically.

## More detail

For the architecture, the database queries, the full evaluation results and how to run the app
yourself, see the [technical details](docs/TECHNICAL.md).

Article text from Wikipedia ([CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)),
prepared by MariaDB as [dataset S](https://github.com/MariaDB/mariadb-wikipedia-datasets).
