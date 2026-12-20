import { ok, fail } from "@/lib/api";
import { getCurrentUser } from "@/lib/auth";
import { resetStore } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * Erase every student's progress (attempts, mastery, interventions, labs, activity). This affects
 * the whole class, so it is restricted to the demo accounts (Aarav, Ms. Rao) rather than any
 * signed-in user — a real student/facilitator account must never be able to reset the whole class.
 */
export async function POST() {
  const user = await getCurrentUser();
  if (!user) return fail("Not signed in", 401);
  if (!user.demo) return fail("Demo reset is only available for demo accounts", 403);
  const store = await resetStore();
  return ok({ reset: true, users: store.users.length });
}
