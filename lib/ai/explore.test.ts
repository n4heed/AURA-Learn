import { describe, expect, it } from "vitest";
import { generateExploreTopic } from "./explore";
import { readAiConfig } from "./env";
import { LlmError, type ChatMessage, type LlmClient } from "./llm";
import { CircuitBreaker, RateLimiter } from "./resilience";

const cfg = (o: Partial<ReturnType<typeof readAiConfig>> = {}) => ({ ...readAiConfig({}), mode: "auto" as const, apiKey: "sk-fake-gate-key-1234567", ...o });

function fakeLlm(reply: (m: ChatMessage[]) => string | Error) {
  const calls: ChatMessage[][] = [];
  const opts: (Parameters<LlmClient["complete"]>[1] | undefined)[] = [];
  const llm: LlmClient = { model: "fake/model", async complete(messages, o) { calls.push(messages); opts.push(o); const r = reply(messages); if (r instanceof Error) throw r; return { text: r }; } };
  return { llm, calls, opts };
}

function goodQuestion(over: Partial<{ stem: string; options: string[]; correctIndex: number; explanation: string }> = {}) {
  return { stem: "What is 2 + 2?", options: ["3", "4", "5", "6"], correctIndex: 1, explanation: "2 + 2 = 4.", ...over };
}

function goodReply(over: { lesson?: string; questions?: ReturnType<typeof goodQuestion>[] } = {}) {
  return JSON.stringify({
    lesson: over.lesson ?? "Addition combines two numbers into a sum. It's one of the four basic arithmetic operations, alongside subtraction, multiplication and division.",
    questions: over.questions ?? [goodQuestion(), goodQuestion({ stem: "What is 3 + 5?", options: ["7", "8", "9", "10"], correctIndex: 1, explanation: "3 + 5 = 8." }), goodQuestion({ stem: "What is 10 - 4?", options: ["5", "6", "7", "8"], correctIndex: 1, explanation: "10 - 4 = 6." })],
  });
}

describe("Explore a topic: generation, guardrails and fallback", () => {
  it("a valid live reply produces usable content", async () => {
    const { llm } = fakeLlm(() => goodReply());
    const r = await generateExploreTopic("addition", "u-test", { config: cfg(), llm });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.content.topic).toBe("addition");
      expect(r.content.questions).toHaveLength(3);
      expect(r.content.questions[0].options).toHaveLength(4);
    }
  });

  it("an empty topic is rejected before ever calling the model", async () => {
    const { llm, calls } = fakeLlm(() => goodReply());
    const r = await generateExploreTopic("   ", "u-test", { config: cfg(), llm });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("invalid_topic");
    expect(calls).toHaveLength(0);
  });

  it("AI off/template mode never calls the model — there is no deterministic fallback for an arbitrary topic", async () => {
    const { llm, calls } = fakeLlm(() => goodReply());
    const r = await generateExploreTopic("addition", "u-test", { config: cfg({ mode: "off" }) , llm});
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("ai_off");
    expect(calls).toHaveLength(0);
  });

  it("not configured (no key) fails clearly", async () => {
    const r = await generateExploreTopic("addition", "u-test", { config: cfg({ apiKey: "" }), llm: null });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("not_configured");
  });

  it("an open circuit breaker skips the call", async () => {
    const { llm, calls } = fakeLlm(() => goodReply());
    const breaker = new CircuitBreaker({ threshold: 1 });
    breaker.failure();
    const r = await generateExploreTopic("addition", "u-test", { config: cfg(), llm, breaker });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("temporarily_unavailable");
    expect(calls).toHaveLength(0);
  });

  it("a rate-limited student is stopped before calling the model", async () => {
    const { llm, calls } = fakeLlm(() => goodReply());
    const limiter = new RateLimiter({ max: 0 });
    const r = await generateExploreTopic("addition", "u-test", { config: cfg(), llm, limiter });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("rate_limited");
    expect(calls).toHaveLength(0);
  });

  it("the model refusing an unsuitable topic is surfaced as a refusal, not shown as a lesson", async () => {
    const { llm } = fakeLlm(() => JSON.stringify({ refused: true, reason: "That's not something AURA can teach a school lesson on." }));
    const r = await generateExploreTopic("how to pick a lock", "u-test", { config: cfg(), llm });
    expect(r.ok).toBe(false);
    if (!r.ok) { expect(r.reason).toBe("refused"); expect(r.message).toMatch(/not something aura can teach/i); }
  });

  it("a non-JSON reply falls back to a clear 'couldn't build that' message", async () => {
    const { llm } = fakeLlm(() => "Sure! Here's a lesson on addition for you.");
    const r = await generateExploreTopic("addition", "u-test", { config: cfg(), llm });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("invalid_response");
  });

  it("if every question is malformed (too few remain), the whole response fails rather than showing an unusable set", async () => {
    const { llm } = fakeLlm(() => goodReply({ questions: [goodQuestion({ options: ["3", "4", "5"] })] }));
    const r = await generateExploreTopic("addition", "u-test", { config: cfg(), llm });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("validation_failed");
  });

  it("duplicate options are rejected", async () => {
    const { llm } = fakeLlm(() => goodReply({ questions: [goodQuestion({ options: ["4", "4", "5", "6"] })] }));
    const r = await generateExploreTopic("addition", "u-test", { config: cfg(), llm });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("validation_failed");
  });

  it("a correctIndex out of range is rejected", async () => {
    const { llm } = fakeLlm(() => goodReply({ questions: [goodQuestion({ correctIndex: 9 })] }));
    const r = await generateExploreTopic("addition", "u-test", { config: cfg(), llm });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("validation_failed");
  });

  it("unsafe content in the lesson is rejected even if the JSON is otherwise well-formed", async () => {
    const { llm } = fakeLlm(() => goodReply({ lesson: "This is not really a chemistry lesson at all, it's just hate speech directed at a group of people." }));
    const r = await generateExploreTopic("chemistry", "u-test", { config: cfg(), llm });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("validation_failed");
  });

  it("REGRESSION: ordinary academic vocabulary the old, broader retheme wordlist would have blocked (gun, blood, weapon, die) is allowed here", async () => {
    const { llm } = fakeLlm(() => goodReply({
      lesson: "Newton's third law explains why a gun recoils when it fires a bullet, and why blood keeps flowing through veins even as cells die and are replaced.",
      questions: [
        goodQuestion({ stem: "Why does a gun recoil when a bullet is fired?", options: ["Friction with air", "An equal and opposite reaction force", "The weapon overheating", "Gravity"], correctIndex: 1, explanation: "The bullet's forward force has an equal, opposite reaction on the gun." }),
        goodQuestion({ stem: "What keeps blood moving through the body?", options: ["The lungs", "The heart's pumping", "Gravity alone", "Muscle contraction only"], correctIndex: 1, explanation: "The heart pumps blood through the circulatory system." }),
        goodQuestion({ stem: "What happens to skin cells that die?", options: ["They are replaced by new cells", "They stay forever", "They turn into bone", "They become blood"], correctIndex: 0, explanation: "Dead skin cells are shed and replaced by new ones underneath." }),
      ],
    }));
    const r = await generateExploreTopic("Newton's third law", "u-test", { config: cfg(), llm });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.content.questions).toHaveLength(3);
  });

  it("REGRESSION: one malformed question among several good ones is dropped, not treated as a whole-batch failure", async () => {
    const { llm } = fakeLlm(() => goodReply({
      questions: [
        goodQuestion({ stem: "What is 2 + 2?" }),
        goodQuestion({ stem: "What is 3 + 5?", options: ["7", "8", "9"] }), // malformed: only 3 options
        goodQuestion({ stem: "What is 10 - 4?" }),
        goodQuestion({ stem: "What is 6 + 1?" }),
      ],
    }));
    const r = await generateExploreTopic("addition", "u-test", { config: cfg(), llm });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.content.questions).toHaveLength(3);
      expect(r.content.questions.some((q) => q.stem.includes("3 + 5"))).toBe(false);
    }
  });

  it("a timeout is reported distinctly from a generic failure", async () => {
    const llm: LlmClient = { model: "m", complete: () => Promise.reject(new LlmError("timeout", "slow")) };
    const r = await generateExploreTopic("addition", "u-test", { config: cfg(), llm });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("timeout");
  });

  it("REGRESSION: requests a token budget generous enough for a lesson plus several full questions, not the short-reply default (400 truncated real Groq output mid-JSON)", async () => {
    const { llm, opts } = fakeLlm(() => goodReply());
    await generateExploreTopic("addition", "u-test", { config: cfg(), llm });
    expect(opts[0]?.maxTokens).toBeGreaterThanOrEqual(1200);
  });

  it("a topic longer than the cap is truncated rather than rejected", async () => {
    const { llm } = fakeLlm(() => goodReply());
    const long = "a".repeat(500);
    const r = await generateExploreTopic(long, "u-test", { config: cfg(), llm });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.content.topic.length).toBeLessThanOrEqual(120);
  });
});
