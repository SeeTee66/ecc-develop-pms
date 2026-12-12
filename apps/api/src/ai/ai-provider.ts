import { createHash } from 'node:crypto';

export const AI_PROVIDER = Symbol('AI_PROVIDER');

export interface AiPrompt {
  system: string;
  user: string;
}

export interface AiResult {
  text: string;
  status: 'generated' | 'fallback' | 'failed';
  provider: 'sandbox' | 'openai';
  latencyMs: number;
}

export interface AiProvider {
  readonly name: 'sandbox' | 'openai';
  complete(prompt: AiPrompt, fallbackText: string): Promise<AiResult>;
}

export function hashFacts(facts: string): string {
  return createHash('sha256').update(facts).digest('hex').slice(0, 32);
}

/**
 * Offline provider (DEC-07b: OpenAI approved, no key in this environment).
 * It does NOT pretend to be a model: it returns the deterministic fallback and
 * labels it 'fallback'. A deployed environment with a key uses the real adapter.
 */
export class SandboxAiProvider implements AiProvider {
  readonly name = 'sandbox' as const;

  async complete(_prompt: AiPrompt, fallbackText: string): Promise<AiResult> {
    const started = Date.now();
    if (process.env.AI_FORCE_FAILURE === '1') {
      return { text: fallbackText, status: 'fallback', provider: this.name, latencyMs: Date.now() - started };
    }
    return { text: fallbackText, status: 'fallback', provider: this.name, latencyMs: Date.now() - started };
  }
}

/**
 * Real OpenAI adapter (EU processing per DEC-07b). Written, NOT RUN: no key here and
 * any failure degrades to the deterministic fallback instead of a silent blank.
 */
export class OpenAiProvider implements AiProvider {
  readonly name = 'openai' as const;

  private readonly apiKey: string;

  private readonly model: string;

  constructor(apiKey = process.env.OPENAI_API_KEY, model = process.env.OPENAI_MODEL ?? 'gpt-4o-mini') {
    if (!apiKey) throw new Error('OPENAI_API_KEY is required for the openai AI provider');
    this.apiKey = apiKey;
    this.model = model;
  }

  async complete(prompt: AiPrompt, fallbackText: string): Promise<AiResult> {
    const started = Date.now();
    try {
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.apiKey}` },
        body: JSON.stringify({
          model: this.model,
          messages: [
            { role: 'system', content: prompt.system },
            { role: 'user', content: prompt.user }
          ],
          temperature: 0.2
        })
      });
      if (!res.ok) return { text: fallbackText, status: 'fallback', provider: this.name, latencyMs: Date.now() - started };
      const json = (await res.json()) as { choices?: { message?: { content?: string } }[] };
      const text = json.choices?.[0]?.message?.content?.trim();
      if (!text) return { text: fallbackText, status: 'fallback', provider: this.name, latencyMs: Date.now() - started };
      return { text, status: 'generated', provider: this.name, latencyMs: Date.now() - started };
    } catch {
      return { text: fallbackText, status: 'fallback', provider: this.name, latencyMs: Date.now() - started };
    }
  }
}

export function createAiProvider(): AiProvider {
  return (process.env.AI_PROVIDER ?? 'sandbox').toLowerCase() === 'openai' ? new OpenAiProvider() : new SandboxAiProvider();
}

/** Which adapter the environment selects — the integration console reports it (FR-25-06). */
export function aiMode(): 'sandbox' | 'live' {
  return (process.env.AI_PROVIDER ?? 'sandbox').toLowerCase() === 'openai' ? 'live' : 'sandbox';
}
