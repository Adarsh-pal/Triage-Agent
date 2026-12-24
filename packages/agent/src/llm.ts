import "dotenv/config";
import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import { calculateCostUsd, type TokenUsage } from "./types.js";

if (!process.env.GEMINI_API_KEY) {
  throw new Error("GEMINI_API_KEY is not set in .env");
}

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

export const PRIMARY_MODEL = "gemini-helium";
export const FAST_MODEL = "gemini-3.5-flash-lite";

let primaryCooldownUntil = 0; // Circuit breaker: skip overloaded primary for 60s

function isTransientApiError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const status = (err as { status?: number }).status;
  if (status && [429, 500, 502, 503, 504].includes(status)) return true;

  const msg = err instanceof Error ? err.message : String(err);
  return /503|429|UNAVAILABLE|RESOURCE_EXHAUSTED|high demand|overloaded|ETIMEDOUT/i.test(msg);
}

async function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const OPTIONAL_FALLBACK = process.env.GEMINI_FALLBACK_MODEL?.trim();

async function generateContentWithResilience(options: {
  model: string;
  systemInstruction: string;
  prompt: string;
}) {
  const primaryCoolingDown = Date.now() < primaryCooldownUntil;

  // Reorder during cooldown instead of dropping the backup model
  const baseOrder =
    options.model === PRIMARY_MODEL
      ? primaryCoolingDown
        ? [FAST_MODEL, PRIMARY_MODEL]
        : [PRIMARY_MODEL, FAST_MODEL]
      : [options.model, PRIMARY_MODEL];

  const modelsToTry = Array.from(
    new Set(OPTIONAL_FALLBACK ? [...baseOrder, OPTIONAL_FALLBACK] : baseOrder)
  );

  let lastError: unknown;

  for (const activeModel of modelsToTry) {
    for (let retry = 0; retry < 4; retry++) {
      try {
        const res = await ai.models.generateContent({
          model: activeModel,
          contents: options.prompt,
          config: {
            systemInstruction: options.systemInstruction,
            responseMimeType: "application/json",
            temperature: 0.1,
          },
        });
        return { res, activeModel };
      } catch (err) {
        lastError = err;
        if (!isTransientApiError(err)) {
          throw err;
        }

        const baseDelay = 1500 * Math.pow(2, retry); // 1.5s, 3s, 6s, 12s
        const jitter = Math.floor(Math.random() * 600);
        const delayMs = baseDelay + jitter;

        console.warn(
          `[LLM Resilience] ${activeModel} returned transient error (attempt ${retry + 1}/4). Retrying in ${delayMs}ms...`
        );
        await sleep(delayMs);
      }
    }

    if (activeModel === PRIMARY_MODEL) {
      primaryCooldownUntil = Date.now() + 60_000;
    }

    if (activeModel !== modelsToTry[modelsToTry.length - 1]) {
      console.warn(
        `[LLM Resilience] ${activeModel} exhausted retries; failing over to next model...`
      );
    }
  }

  throw lastError;
}

export async function generateStructuredJson<T>(options: {
  model: string;
  systemInstruction: string;
  prompt: string;
  schema: z.ZodType<T>;
}): Promise<{ data: T; usage: TokenUsage }> {
  const { model, systemInstruction, schema } = options;
  let currentPrompt = options.prompt;
  let totalPromptTokens = 0;
  let totalCompletionTokens = 0;
  let totalCostUsd = 0;

  for (let attempt = 1; attempt <= 2; attempt++) {
    const { res, activeModel } = await generateContentWithResilience({
      model,
      systemInstruction,
      prompt: currentPrompt,
    });

    const pTokens = res.usageMetadata?.promptTokenCount ?? 0;
    const cTokens = res.usageMetadata?.candidatesTokenCount ?? 0;
    totalPromptTokens += pTokens;
    totalCompletionTokens += cTokens;
    totalCostUsd += calculateCostUsd(activeModel, pTokens, cTokens);

    const rawText = res.text?.trim();
    if (!rawText) {
      throw new Error(`Model ${activeModel} returned an empty response`);
    }

    try {
      const parsed = JSON.parse(rawText);
      const validated = schema.parse(parsed);
      return {
        data: validated,
        usage: {
          promptTokens: totalPromptTokens,
          completionTokens: totalCompletionTokens,
          costUsd: Number(totalCostUsd.toFixed(6)),
        },
      };
    } catch (err) {
      if (attempt === 2) {
        throw new Error(
          `Structured JSON validation failed on attempt 2 (${activeModel}): ${
            err instanceof Error ? err.message : String(err)
          }\nRaw output: ${rawText}`
        );
      }
      const errDetail = err instanceof z.ZodError ? JSON.stringify(err.issues) : String(err);
      currentPrompt = `${options.prompt}\n\nYour previous JSON failed schema validation with error:\n${errDetail}\nReturn ONLY valid JSON conforming strictly to the required schema.`;
    }
  }

  throw new Error("Unreachable");
}