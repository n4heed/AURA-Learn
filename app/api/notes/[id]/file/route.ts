import { fail } from "@/lib/api";
import { getCurrentUser } from "@/lib/auth";
import { getStore } from "@/lib/db";
import { getNote, readNoteFile } from "@/lib/notes";
import { getStudentProfile } from "@/lib/repo";

export const dynamic = "force-dynamic";

/**
 * Streams a note's file. Authorization is per-note, not just per-role: a facilitator can read any
 * note, a student only one published to their own cohort. The path on disk is derived entirely from
 * the note's server-generated storageKey (lib/notes.ts#notePath) — nothing here comes from the client.
 */
export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return fail("Not signed in", 401);

  const { id } = await ctx.params;
  const note = getNote(await getStore(), id);
  if (!note) return fail("Unknown note", 404);

  if (user.role === "student") {
    const profile = await getStudentProfile(user.id);
    if (!profile || profile.classId !== note.classId) return fail("Not authorized to view this note", 403);
  }

  let buf: Buffer;
  try {
    buf = await readNoteFile(note);
  } catch {
    return fail("The file for this note is missing", 404);
  }

  const safeName = note.fileName.replace(/[^\w.\- ]/g, "_");
  return new Response(new Uint8Array(buf), {
    headers: {
      "Content-Type": note.mimeType,
      "Content-Length": String(buf.length),
      "Content-Disposition": `inline; filename="${safeName}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
