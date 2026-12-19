import { ok, fail } from "@/lib/api";
import { getCurrentUser } from "@/lib/auth";
import { getStore, resetStore } from "@/lib/db";
import { deleteNoteFile } from "@/lib/notes";

export const dynamic = "force-dynamic";

/**
 * Restore the seeded demo story. This wipes every student's attempts, mastery and interventions
 * back to the seed, so it is restricted to the demo accounts (Aarav, Ms. Rao) rather than any
 * signed-in user — a real student/facilitator account must never be able to reset the whole class.
 */
export async function POST() {
  const user = await getCurrentUser();
  if (!user) return fail("Not signed in", 401);
  if (!user.demo) return fail("Demo reset is only available for demo accounts", 403);
  // The seed has no notes, so uploaded files would otherwise be left behind with nothing pointing at them.
  const uploaded = (await getStore()).notes;
  const store = await resetStore();
  await Promise.all(uploaded.map((n) => deleteNoteFile(n)));
  return ok({ reset: true, users: store.users.length });
}
