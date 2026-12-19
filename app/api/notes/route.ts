import { fail, ok } from "@/lib/api";
import { getCurrentUser } from "@/lib/auth";
import { mutate, getStore } from "@/lib/db";
import { createNote, listNotesForFacilitator, listNotesForStudent, MAX_NOTE_SIZE, saveNoteFile, sniffFileType, toPublicNote } from "@/lib/notes";
import { getStudentProfile } from "@/lib/repo";

export const dynamic = "force-dynamic";

/** Facilitator: every note for their class. Student: only notes published to their own cohort. */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return fail("Not signed in", 401);

  const store = await getStore();
  if (user.role === "facilitator") return ok({ notes: listNotesForFacilitator(store).map(toPublicNote) });

  const profile = await getStudentProfile(user.id);
  if (!profile) return fail("No student profile found", 404);
  return ok({ notes: listNotesForStudent(store, profile.classId).map(toPublicNote) });
}

/** Facilitator-only upload. multipart/form-data: title (required), description, subjectId, topicId, file (required). */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user || user.role !== "facilitator") return fail("Only a facilitator can upload a note", 401);

  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.includes("multipart/form-data")) return fail("Expected multipart/form-data");

  const form = await request.formData().catch(() => null);
  if (!form) return fail("Could not read the upload");

  const title = String(form.get("title") ?? "").trim();
  const description = String(form.get("description") ?? "").trim();
  const subjectId = String(form.get("subjectId") ?? "").trim();
  const topicId = String(form.get("topicId") ?? "").trim();
  const file = form.get("file");

  if (!title) return fail("Title is required");
  if (title.length > 160) return fail("Title is too long");
  if (description.length > 2000) return fail("Description is too long");
  if (!(file instanceof File)) return fail("A file is required");
  if (file.size === 0) return fail("The file is empty");
  if (file.size > MAX_NOTE_SIZE) return fail(`File is too large. Maximum size is ${MAX_NOTE_SIZE / (1024 * 1024)} MB.`);

  const store = await getStore();
  if (subjectId && !store.subjects.some((s) => s.id === subjectId)) return fail("Unknown subject");
  if (topicId && !store.topics.some((t) => t.id === topicId)) return fail("Unknown topic");

  const buf = Buffer.from(await file.arrayBuffer());
  const detected = sniffFileType(buf, file.name);
  if ("error" in detected) return fail(detected.error);

  const saved = await saveNoteFile(buf, detected.kind);
  const note = await mutate((s) =>
    createNote(
      s,
      {
        title, description: description || undefined,
        fileName: file.name.slice(0, 200) || "upload", storageKey: saved.storageKey, blobUrl: saved.blobUrl, fileKind: detected.kind,
        mimeType: detected.mimeType, size: file.size, uploadedBy: user.id,
        subjectId: subjectId || undefined, topicId: topicId || undefined,
      },
      new Date(),
    ),
  );
  return ok({ note: toPublicNote(note) }, { status: 201 });
}
