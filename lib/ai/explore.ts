import type { AiConfig } from "./env";
import { aiConfigured } from "./env";
import { buildExploreMessages, parseExploreCandidate, validateExploreCandidate, type ValidatedExploreQuestion } from "./explorePrompt";
import type { LlmClient } from "./llm";
import type { CircuitBreaker, RateLimiter } from "./resilience";

/**
 * "Explore a topic": the student names any concept on the home page, and AURA generates a short
 * lesson plus a few practice questions for it, live. Deliberately a lightweight, standalone mode —
 * it does not touch mastery, struggle, prerequisites or the facilitator system. See PRD note:
 * generated content is not part of the tracked curriculum, just a quick way to look something up.
 *
 * Unlike re-theming or the tutor, there is no deterministic fallback here: nothing exists for an
 * arbitrary topic until the AI produces it, so when the AI is off, unavailable or fails validation,
 * the honest answer is "AURA can't build that right now" rather than a fabricated substitute.
 */

export type ExploreFallbackReason = "invalid_topic" | "ai_off" | "not_configured" | "rate_limited" | "temporarily_unavailable" | "timeout" | "http_error" | "invalid_response" | "refused" | "validation_failed";

export interface ExploreContent {
  topic: string;
  lesson: string;
  questions: ValidatedExploreQuestion[];
}

export type ExploreOutcome =
  | { ok: true; content: ExploreContent; model?: string }
  | { ok: false; reason: ExploreFallbackReason; message: string };

export interface ExploreDeps {
  config: AiConfig;
  llm?: LlmClient | null;
  breaker?: CircuitBreaker;
  limiter?: RateLimiter;
}

const MAX_TOPIC_LEN = 120;

export async function generateExploreTopic(rawTopic: string, studentId: string, deps: ExploreDeps): Promise<ExploreOutcome> {
  const topic = rawTopic.trim().slice(0, MAX_TOPIC_LEN);
  if (!topic) return { ok: false, reason: "invalid_topic", message: "Tell AURA what you'd like to learn about." };

  if (deps.config.mode === "off" || deps.config.mode === "template") {
    return { ok: false, reason: "ai_off", message: "Exploring a new topic needs a live AI connection, which isn't turned on right now." };
  }
  if (!aiConfigured(deps.config) || !deps.llm) {
    return { ok: false, reason: "not_configured", message: "Exploring a new topic needs a live AI connection, which isn't set up yet." };
  }
  if (deps.breaker && !deps.breaker.canCall()) {
    return { ok: false, reason: "temporarily_unavailable", message: "AURA's AI is cooling down after some errors — try again in a minute." };
  }
  if (deps.limiter && !deps.limiter.allow(studentId)) {
    return { ok: false, reason: "rate_limited", message: "That's a lot of requests in a short time — try again shortly." };
  }

  try {
    // A lesson plus four full MCQ questions runs far longer than a re-theme or a coaching reply —
    // the default 400-token budget truncates it mid-JSON, which is what "validation_failed" from
    // an otherwise-healthy model almost always means in practice.
    const { text } = await deps.llm.complete(buildExploreMessages(topic), { timeoutMs: deps.config.timeoutMs, maxTokens: 1600 });
    deps.breaker?.success();
    const cand = parseExploreCandidate(text);
    if (!cand) return { ok: false, reason: "invalid_response", message: "AURA couldn't put together a lesson on that just now. Try again." };
    if (cand.refused) return { ok: false, reason: "refused", message: cand.reason?.trim() || "That doesn't look like a topic AURA can build a lesson on. Try a school subject or concept." };
    const validation = validateExploreCandidate(cand);
    if (!validation.ok) return { ok: false, reason: "validation_failed", message: "AURA's draft didn't check out, so it wasn't shown. Try again, or word the topic differently." };
    return { ok: true, content: { topic, lesson: validation.lesson, questions: validation.questions }, model: deps.llm.model };
  } catch (e) {
    deps.breaker?.failure();
    const kind = (e as { kind?: string }).kind;
    return kind === "timeout"
      ? { ok: false, reason: "timeout", message: "That took too long to generate. Try again." }
      : { ok: false, reason: "http_error", message: "AURA couldn't reach the AI service. Try again in a moment." };
  }
}
