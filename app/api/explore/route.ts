import { exploreTopicWithApp } from "@/lib/ai";
import { saveExploreSession } from "@/lib/ai/exploreSessions";
import { fail, ok } from "@/lib/api";
import { getStudentUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * "Explore a topic": the student names any concept, AURA generates a short lesson and a few
 * practice questions for it on the spot. Standalone — no mastery/struggle/prerequisite tracking,
 * no facilitator involvement, nothing written to the durable store.
 *   body: { topic: string }
 */
export async function POST(request: Request) {
  const user = await getStudentUser();
  if (!user) return fail("Not signed in as a student", 401);
  const body = (await request.json().catch(() => null)) as { topic?: string } | null;
  if (!body?.topic?.trim()) return fail("Tell AURA what you'd like to learn about.");

  const outcome = await exploreTopicWithApp(body.topic, user.id);
  if (!outcome.ok) return fail(outcome.message, 422);

  const { sessionId, questions } = saveExploreSession(user.id, outcome.content.topic, outcome.content.questions);
  return ok({
    sessionId,
    topic: outcome.content.topic,
    lesson: outcome.content.lesson,
    questions: questions.map((q) => ({ id: q.id, stem: q.stem, options: q.options })),
  });
}
