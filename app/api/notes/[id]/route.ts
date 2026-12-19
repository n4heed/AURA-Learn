import { fail, ok } from "@/lib/api";
import { getCurrentUser } from "@/lib/auth";
import { getStore, mutate } from "@/lib/db";
import { deleteNote, deleteNoteFile, getNote } from "@/lib/notes";

export const dynamic = "force-dynamic";

/** Facilitator-only. Removes the note's metadata and its stored file. */
export async function DELETE(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user || user.role !== "facilitator") return fail("Only a facilitator can delete a note", 401);

  const { id } = await ctx.params;
  if (!getNote(await getStore(), id)) return fail("Unknown note", 404);

  const removed = await mutate((s) => deleteNote(s, id));
  if (!removed) return fail("Unknown note", 404);
  await deleteNoteFile(removed);
  return ok({ id });
}
