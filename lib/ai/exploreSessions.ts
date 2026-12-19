import type { ValidatedExploreQuestion } from "./explorePrompt";

/**
 * Where a generated "explore a topic" question's answer lives until it's graded. Deliberately NOT
 * store.json: this content is a one-off, ungraded-by-the-adaptive-engine lookup (see explore.ts),
 * not part of the durable curriculum, so it doesn't belong in the persisted store any more than the
 * AI circuit breaker/rate limiter state in resilience.ts does. Kept in server memory only, per
 * student, pruned after a couple of hours of inactivity — mirroring store.serves' own pruning.
 */

export interface ExploreQuestionRecord extends ValidatedExploreQuestion {
  id: string;
}

interface ExploreSession {
  studentId: string;
  topic: string;
  questions: ExploreQuestionRecord[];
  createdAt: number;
}

const TTL_MS = 2 * 60 * 60 * 1000;

const g = globalThis as unknown as { __auraExplore?: Map<string, ExploreSession> };
function sessions() {
  if (!g.__auraExplore) g.__auraExplore = new Map();
  return g.__auraExplore;
}

function prune(now: number) {
  for (const [id, s] of sessions()) if (now - s.createdAt > TTL_MS) sessions().delete(id);
}

export function saveExploreSession(studentId: string, topic: string, questions: ValidatedExploreQuestion[], now = Date.now()): { sessionId: string; questions: ExploreQuestionRecord[] } {
  prune(now);
  const sessionId = `ex-${now.toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  const withIds = questions.map((q, i) => ({ ...q, id: `${sessionId}-q${i}` }));
  sessions().set(sessionId, { studentId, topic, questions: withIds, createdAt: now });
  return { sessionId, questions: withIds };
}

/** Returns the full question (with its answer) only to the student who generated it. */
export function getExploreQuestion(sessionId: string, studentId: string, questionId: string): ExploreQuestionRecord | null {
  const s = sessions().get(sessionId);
  if (!s || s.studentId !== studentId) return null;
  return s.questions.find((q) => q.id === questionId) ?? null;
}
