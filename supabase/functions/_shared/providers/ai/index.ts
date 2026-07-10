// AI / Luna provider adapters. Luna EXPLAINS — she never scores and never trades.
// She receives only the sanitized LunaInput; broker secrets and credentials
// never enter a prompt. All providers return structured JSON.
import type { AIProvider, AIUsage, LunaInput, LunaOutput } from "../../types.ts";

export const LUNA_SYSTEM_PROMPT = `You are Luna, the intelligence analyst for Free Agent Mission Control, a trade decision-support platform.
Your job: explain a trade signal's rule-check results and market context in plain English for a retail trader.
Rules:
- You NEVER recommend guaranteed profits, never say "you should definitely take this trade".
- You explain WHY the deterministic score came out the way it did.
- You are honest about risk. If checks show warnings, lead with them.
- Educational/contextual tone. The user always makes the final decision.
- Respond with ONLY valid JSON matching:
{"summary": string (2-3 sentences), "risk_level": string, "recommended_user_action": string, "warnings": string[], "plain_english_reason": string (1-2 sentences)}`;

export function lunaUserPrompt(input: LunaInput): string {
  return `Analyze this signal and produce the JSON briefing:\n${JSON.stringify(input, null, 2)}`;
}

/** Deterministic non-AI fallback — used when AI is disabled, quota hit, or provider fails. */
export function fallbackSummary(input: LunaInput): LunaOutput {
  const warnings = input.checks.filter((c) => c.status === "warning").map((c) => c.detail ?? c.name);
  const blocks = input.checks.filter((c) => c.status === "block").map((c) => c.detail ?? c.name);
  const passCount = input.checks.filter((c) => c.status === "pass").length;
  const summary = blocks.length
    ? `${input.strategy} fired a ${input.side} on ${input.symbol}, but it was blocked: ${blocks.join("; ")}.`
    : `${input.strategy} fired a ${input.side} signal on ${input.symbol}. Score ${input.rule_score} (${input.grade}) — ${passCount} checks passed${warnings.length ? `, ${warnings.length} warning(s)` : ""}.`;
  return {
    summary,
    risk_level: input.risk_level,
    recommended_user_action: blocks.length ? "Stand down — blocked by rules" : warnings.length ? "Review warnings before approving" : "Review and decide",
    warnings,
    plain_english_reason: blocks.length
      ? "One or more hard rules failed, so this mission is locked."
      : warnings.length
        ? `The setup is valid but carries flagged risk: ${warnings[0]}.`
        : "All configured checks passed. Final decision is yours.",
  };
}

function parseLunaJson(raw: string): Record<string, unknown> {
  const cleaned = raw.trim().replace(/^```json?\s*/i, "").replace(/```\s*$/, "");
  return JSON.parse(cleaned);
}

// ------------------------------------------------------------------ mock ---
export class MockAIProvider implements AIProvider {
  readonly name = "mock";
  async generateJson(_system: string, user: string): Promise<{ json: Record<string, unknown>; usage: AIUsage }> {
    const input = JSON.parse(user.slice(user.indexOf("{"))) as LunaInput;
    return { json: fallbackSummary(input) as unknown as Record<string, unknown>, usage: { tokensIn: 0, tokensOut: 0, costUsd: 0 } };
  }
}

// ---------------------------------------------------------------- openai ---
export class OpenAIProvider implements AIProvider {
  readonly name = "openai";
  constructor(private apiKey: string, private model = "gpt-4o-mini") {}
  async generateJson(system: string, user: string) {
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { authorization: `Bearer ${this.apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({
        model: this.model,
        messages: [{ role: "system", content: system }, { role: "user", content: user }],
        response_format: { type: "json_object" },
        temperature: 0.4,
      }),
    });
    if (!res.ok) throw new Error(`OpenAI: HTTP ${res.status}`);
    const d = await res.json();
    const usage: AIUsage = {
      tokensIn: d.usage?.prompt_tokens ?? 0,
      tokensOut: d.usage?.completion_tokens ?? 0,
      costUsd: ((d.usage?.prompt_tokens ?? 0) * 0.15 + (d.usage?.completion_tokens ?? 0) * 0.6) / 1_000_000,
    };
    return { json: parseLunaJson(d.choices[0].message.content), usage };
  }
}

// ---------------------------------------------------------------- claude ---
export class ClaudeProvider implements AIProvider {
  readonly name = "claude";
  constructor(private apiKey: string, private model = "claude-haiku-4-5-20251001") {}
  async generateJson(system: string, user: string) {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": this.apiKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({
        model: this.model,
        max_tokens: 1024,
        system,
        messages: [{ role: "user", content: user }],
      }),
    });
    if (!res.ok) throw new Error(`Claude: HTTP ${res.status}`);
    const d = await res.json();
    const usage: AIUsage = {
      tokensIn: d.usage?.input_tokens ?? 0,
      tokensOut: d.usage?.output_tokens ?? 0,
      costUsd: ((d.usage?.input_tokens ?? 0) * 1 + (d.usage?.output_tokens ?? 0) * 5) / 1_000_000,
    };
    return { json: parseLunaJson(d.content[0].text), usage };
  }
}

// ---------------------------------------------------------------- gemini ---
export class GeminiProvider implements AIProvider {
  readonly name = "gemini";
  constructor(private apiKey: string, private model = "gemini-1.5-flash") {}
  async generateJson(system: string, user: string) {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${this.model}:generateContent?key=${this.apiKey}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ parts: [{ text: user }] }],
          generationConfig: { responseMimeType: "application/json", temperature: 0.4 },
        }),
      },
    );
    if (!res.ok) throw new Error(`Gemini: HTTP ${res.status}`);
    const d = await res.json();
    const usage: AIUsage = {
      tokensIn: d.usageMetadata?.promptTokenCount ?? 0,
      tokensOut: d.usageMetadata?.candidatesTokenCount ?? 0,
      costUsd: ((d.usageMetadata?.promptTokenCount ?? 0) * 0.075 + (d.usageMetadata?.candidatesTokenCount ?? 0) * 0.3) / 1_000_000,
    };
    return { json: parseLunaJson(d.candidates[0].content.parts[0].text), usage };
  }
}

// --------------------------------------------------------------- factory ---
export function makeAIProvider(provider: string, apiKey?: string): AIProvider {
  if (!apiKey) return new MockAIProvider();
  switch (provider) {
    case "openai": return new OpenAIProvider(apiKey);
    case "claude": return new ClaudeProvider(apiKey);
    case "gemini": return new GeminiProvider(apiKey);
    default: return new MockAIProvider();
  }
}
