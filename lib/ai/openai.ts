// lib/ai/openai.ts
import OpenAI from "openai";

let openAIClient: OpenAI | null = null;

/**
 * OpenAI retired the GPT-5 and o3 models on 11/12/2026 (a call to them answers «404 … has been deprecated»). Any
 * model name that still says the old one (an environment variable in Vercel, a saved setting) goes to its official
 * replacement, so nothing breaks while the settings are updated.
 */
export const RETIRED_MODELS: Record<string, string> = {
  "gpt-5": "gpt-6.2-sol", "gpt-5-mini": "gpt-6.1-terra", "gpt-5-nano": "gpt-6-luna", "gpt-5-pro": "gpt-6.2-sol", o3: "gpt-6.2-sol", "o3-pro": "gpt-6.2-sol",
};
export function currentModel(model: string): string {
  const base = model.replace(/-\d{4}-\d{2}-\d{2}$/, "");
  return RETIRED_MODELS[base] ?? model;
}

/** Every request through the shared client goes with a current model (see RETIRED_MODELS). */
const upgradingFetch: typeof fetch = async (input, init) => {
  if (init?.body && typeof init.body === "string" && init.body.includes('"model"')) {
    try {
      const body = JSON.parse(init.body) as { model?: unknown };
      if (typeof body.model === "string" && currentModel(body.model) !== body.model) init = { ...init, body: JSON.stringify({ ...body, model: currentModel(body.model) }) };
    } catch { /* not JSON: as it is */ }
  }
  return fetch(input, init);
};

export function getOpenAIClient() {
  const apiKey = process.env.OPENAI_API_KEY;

  if (!apiKey) {
    throw new Error(
      "No se ha configurado la variable de entorno OPENAI_API_KEY",
    );
  }

  if (!openAIClient) {
    openAIClient = new OpenAI({
      apiKey,
      fetch: upgradingFetch,
    });
  }

  return openAIClient;
}

/**
 * Alias de compatibilidad para servicios anteriores.
 */
export function getOpenAI() {
  return getOpenAIClient();
}

/** General-purpose model for chat, retrieval and other assistant tasks. */
export function getOpenAIModel() {
  const model = process.env.OPENAI_MODEL?.trim();
  if (!model) {
    throw new Error("No se ha configurado OPENAI_MODEL");
  }
  return currentModel(model);
}

export function getKnowledgeImportModel() {
  const model =
    process.env.OPENAI_KNOWLEDGE_IMPORT_MODEL?.trim();

  if (!model) {
    throw new Error(
      "No se ha configurado OPENAI_KNOWLEDGE_IMPORT_MODEL",
    );
  }

  return currentModel(model);
}