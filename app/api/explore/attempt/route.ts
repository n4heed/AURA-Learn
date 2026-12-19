import { getExploreQuestion } from "@/lib/ai/exploreSessions";
import { fail, ok } from "@/lib/api";
import { getStudentUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * Grades one answer from an "explore a topic" session. Deliberately NOT wired into submitAttempt /
 * the adaptive engine — this is a standalone lookup, not part of the tracked curriculum, so nothing
 * here touches mastery, struggle, or store.attempts.
 *   body: { sessionId, questionId, answer }
 */
export async function POST(request: Request) {
  const user = await getStudentUser();
  if (!user) return fail("Not signed in as a student", 401);
  const body = (await request.json().catch(() => null)) as { sessionId?: string; questionId?: string; answer?: string } | null;
  if (!body?.sessionId || !body?.questionId || typeof body.answer !== "string") return fail("sessionId, questionId and answer are required");

  const question = getExploreQuestion(body.sessionId, user.id, body.questionId);
  if (!question) return fail("This practice session has expired. Generate the topic again.", 404);

  const correctAnswer = question.options[question.correctIndex];
  const correct = body.answer.trim() === correctAnswer;
  return ok({ correct, correctAnswer, explanation: question.explanation });
}
