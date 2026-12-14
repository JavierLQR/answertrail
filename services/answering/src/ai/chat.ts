// Gemini para el answerer: evaluar, responder y reformular, con temperatura 0 y salida estructurada
// (un esquema de respuesta que Gemini respeta, y zod que lo comprueba). Los prompts, en prompts.ts.
import { parseJson } from '@answertrail/contracts';
import { z } from 'zod';

import type { AnswererDeps } from '../answering/types';
import { PermanentAiError } from './errors';
import { createGemini, type GeminiOptions } from './gemini';
import { answerPrompt, evaluatePrompt, reformulatePrompt } from './prompts';

const Generated = z.object({
  candidates: z
    .array(
      z.object({
        // Sin `parts` cuando se corta (MAX_TOKENS) o se niega: se trata como "sin texto".
        content: z
          .object({ parts: z.array(z.object({ text: z.string().default('') })).default([]) })
          .optional(),
        finishReason: z.string().optional(),
      }),
    )
    .default([]),
  usageMetadata: z.object({ totalTokenCount: z.number().default(0) }).optional(),
});

// Los esquemas de respuesta en el formato de Gemini (un subconjunto de OpenAPI) y su versión en zod.
const object = (properties: Record<string, unknown>) => ({
  type: 'OBJECT',
  properties,
  required: Object.keys(properties),
});
const Evaluation = {
  gemini: object({ suficiente: { type: 'BOOLEAN' } }),
  zod: z.object({ suficiente: z.boolean() }),
};
const Answer = {
  gemini: object({
    respuesta: { type: 'STRING' },
    trozosUsados: { type: 'ARRAY', items: { type: 'INTEGER' } },
  }),
  zod: z.object({ respuesta: z.string(), trozosUsados: z.array(z.number().int()) }),
};
const Reformulation = {
  gemini: object({ consulta: { type: 'STRING' } }),
  zod: z.object({ consulta: z.string().trim().min(1) }),
};

type Chat = Pick<AnswererDeps, 'evaluate' | 'answer' | 'reformulate'>;

/** Las respuestas son cortas: un tope evita llamadas largas (y gastar el tiempo de la Lambda). */
const MAX_OUTPUT_TOKENS = 1024;

export function createChat(apiKey: string, model: string, options: GeminiOptions = {}): Chat {
  const gemini = createGemini(apiKey, options);

  async function generate<T>(
    prompt: { system: string; user: string },
    schema: { gemini: object; zod: z.ZodType<T> },
  ): Promise<{ value: T; tokens: number }> {
    const response = await gemini(
      model,
      'generateContent',
      {
        systemInstruction: { parts: [{ text: prompt.system }] },
        contents: [{ role: 'user', parts: [{ text: prompt.user }] }],
        generationConfig: {
          temperature: 0,
          maxOutputTokens: MAX_OUTPUT_TOKENS,
          responseMimeType: 'application/json',
          responseSchema: schema.gemini,
        },
      },
      Generated,
    );
    const [candidate] = response.candidates;
    const text = candidate?.content?.parts.map((part) => part.text).join('') ?? '';
    // Sin texto, Gemini se negó (seguridad, recitación…): con temperatura 0, reintentar da lo mismo.
    if (!text) {
      throw new PermanentAiError(
        `Gemini no respondió (${candidate?.finishReason ?? 'sin candidatos'})`,
      );
    }
    return {
      value: parseJson(schema.zod, text),
      tokens: response.usageMetadata?.totalTokenCount ?? 0,
    };
  }

  return {
    async evaluate(question, chunks) {
      const { value, tokens } = await generate(evaluatePrompt(question, chunks), Evaluation);
      return { enough: value.suficiente, tokens };
    },
    async answer(question, chunks) {
      const { value, tokens } = await generate(answerPrompt(question, chunks), Answer);
      return { answer: value.respuesta, usedChunks: value.trozosUsados, tokens };
    },
    async reformulate(question, tried) {
      const { value, tokens } = await generate(reformulatePrompt(question, tried), Reformulation);
      return { query: value.consulta, tokens };
    },
  };
}
