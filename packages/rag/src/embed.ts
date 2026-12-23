import "dotenv/config";
import { GoogleGenAI } from "@google/genai";

const EMBEDDING_MODEL = "gemini-embedding-2";
export const EMBEDDING_DIMS = 768;

if (!process.env.GEMINI_API_KEY) {
  throw new Error("GEMINI_API_KEY is not set in .env");
}

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

export async function embedDocument(title: string, text: string): Promise<number[]> {
  const formatted = `title: ${title} | text: ${text}`;
  const res = await ai.models.embedContent({
    model: EMBEDDING_MODEL,
    contents: formatted,
    config: { outputDimensionality: EMBEDDING_DIMS },
  });

  const values = res.embeddings?.[0]?.values;
  if (!values || values.length !== EMBEDDING_DIMS) {
    throw new Error(`Expected ${EMBEDDING_DIMS}-dim embedding, got ${values?.length ?? 0}`);
  }
  return values;
}

export async function embedQuery(query: string): Promise<number[]> {
  const formatted = `task: search result | query: ${query}`;
  const res = await ai.models.embedContent({
    model: EMBEDDING_MODEL,
    contents: formatted,
    config: { outputDimensionality: EMBEDDING_DIMS },
  });

  const values = res.embeddings?.[0]?.values;
  if (!values || values.length !== EMBEDDING_DIMS) {
    throw new Error(`Expected ${EMBEDDING_DIMS}-dim embedding, got ${values?.length ?? 0}`);
  }
  return values;
}