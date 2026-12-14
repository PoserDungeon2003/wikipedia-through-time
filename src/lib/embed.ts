/**
 * Embed a question with BAAI/bge-m3, the model that made the article vectors in dataset S.
 * The question must be embedded with the same model, or the distances mean nothing.
 *
 * EMBEDDING_PROVIDER picks where bge-m3 runs:
 *   ollama      (default) Ollama's /api/embed, e.g. the ollama container in docker-compose.yml
 *   openai      any OpenAI-compatible /embeddings endpoint serving bge-m3 (e.g. DeepInfra:
 *               EMBEDDING_BASE_URL=https://api.deepinfra.com/v1/openai, EMBEDDING_MODEL=BAAI/bge-m3)
 *   huggingface Hugging Face Inference (feature-extraction), needs HF_TOKEN
 */

import { assertBackend } from "./db";

const DIMENSIONS = 1024;

export interface EmbedResult {
  vector: number[];
  ms: number;
  provider: string;
}

export async function embed(text: string): Promise<EmbedResult> {
  assertBackend();
  const provider = process.env.EMBEDDING_PROVIDER ?? "ollama";
  const t = performance.now();
  let vector: number[];
  if (provider === "ollama") vector = await viaOllama(text);
  else if (provider === "openai") vector = await viaOpenAICompatible(text);
  else if (provider === "huggingface") vector = await viaHuggingFace(text);
  else throw new Error(`Unknown EMBEDDING_PROVIDER: ${provider}`);
  if (vector.length !== DIMENSIONS) {
    throw new Error(`Embedding has ${vector.length} dimensions, expected ${DIMENSIONS} (bge-m3)`);
  }
  return { vector, ms: Math.round(performance.now() - t), provider };
}

async function post(url: string, body: unknown, headers: Record<string, string> = {}): Promise<unknown> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`Embedding request failed (${res.status}): ${(await res.text()).slice(0, 300)}`);
  return res.json();
}

async function viaOllama(text: string): Promise<number[]> {
  const base = process.env.OLLAMA_URL ?? "http://localhost:11434";
  const data = (await post(`${base}/api/embed`, {
    model: process.env.EMBEDDING_MODEL ?? "bge-m3",
    input: [text],
    truncate: true,
    // Questions are short: a small context keeps Ollama on CPU fast (~0.7 s instead of ~3 s).
    options: { num_ctx: 1024, num_batch: 1024 },
  })) as { embeddings: number[][] };
  return data.embeddings[0];
}

async function viaOpenAICompatible(text: string): Promise<number[]> {
  const base = required("EMBEDDING_BASE_URL").replace(/\/$/, "");
  const data = (await post(
    `${base}/embeddings`,
    { model: process.env.EMBEDDING_MODEL ?? "BAAI/bge-m3", input: [text], encoding_format: "float" },
    { authorization: `Bearer ${required("EMBEDDING_API_KEY")}` },
  )) as { data: { embedding: number[] }[] };
  return data.data[0].embedding;
}

async function viaHuggingFace(text: string): Promise<number[]> {
  const model = process.env.EMBEDDING_MODEL ?? "BAAI/bge-m3";
  const data = (await post(
    `https://router.huggingface.co/hf-inference/models/${model}/pipeline/feature-extraction`,
    { inputs: [text], normalize: true },
    { authorization: `Bearer ${required("HF_TOKEN")}` },
  )) as number[][];
  return data[0];
}

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set`);
  return v;
}
