import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { del, get, put } from "@vercel/blob";
import { CLASS_ID } from "./seed";
import type { Note, NoteFileKind, Store } from "./types";

/**
 * Facilitator-published learning materials ("Notes").
 *
 * The file itself lives in Vercel Blob when a Blob store is connected (Vercel's serverless
 * functions have no writable, shared filesystem to keep local files on), or on local disk
 * outside `public/` otherwise. Either way, a blob's URL is a long unguessable token, but it is
 * still never sent to the client directly: every read goes through /api/notes/[id]/file, which
 * checks the caller is signed in and allowed to see that specific note before fetching the file.
 *
 * A connected store sets either BLOB_READ_WRITE_TOKEN (a static token) or BLOB_STORE_ID (the
 * @vercel/blob SDK then authenticates itself via the runtime's OIDC token) — this project's store
 * was provisioned with the latter, so both must be checked.
 */

function blobConfigured() {
  return !!(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);
}

export const MAX_NOTE_SIZE = 10 * 1024 * 1024;

/** Resolved per call (not cached at import time) so tests can point it elsewhere via AURA_UPLOADS_DIR. */
export function uploadDir() {
  return process.env.AURA_UPLOADS_DIR
    ? path.resolve(process.env.AURA_UPLOADS_DIR)
    : path.join(process.cwd(), "data", "uploads", "notes");
}

interface TypeRule {
  kind: NoteFileKind;
  mimeType: string;
  /** Returns true if the buffer's actual bytes look like this type. Never trust the browser's claim alone. */
  sniff: (buf: Buffer) => boolean;
}

function isZip(buf: Buffer) {
  // DOCX/PPTX are both zip containers (OOXML); the four-byte local-file-header signature is what we can
  // check without a zip parser. This confirms "it's a zip", not "it's specifically a docx vs a pptx" —
  // documented as a known limitation rather than silently trusted.
  return buf.length > 4 && buf[0] === 0x50 && buf[1] === 0x4b && (buf[2] === 0x03 || buf[2] === 0x05 || buf[2] === 0x07);
}

function isMostlyText(buf: Buffer) {
  if (buf.length === 0) return true;
  const sample = buf.subarray(0, Math.min(buf.length, 8192));
  let suspicious = 0;
  for (const byte of sample) {
    if (byte === 0) return false; // NUL byte: not plain text
    if (byte < 9 || (byte > 13 && byte < 32)) suspicious++;
  }
  return suspicious / sample.length < 0.05;
}

const RULES: TypeRule[] = [
  { kind: "pdf", mimeType: "application/pdf", sniff: (b) => b.subarray(0, 5).toString("latin1") === "%PDF-" },
  { kind: "png", mimeType: "image/png", sniff: (b) => b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 },
  { kind: "jpg", mimeType: "image/jpeg", sniff: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { kind: "webp", mimeType: "image/webp", sniff: (b) => b.length > 12 && b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP" },
  { kind: "docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", sniff: isZip },
  { kind: "pptx", mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation", sniff: isZip },
  { kind: "txt", mimeType: "text/plain", sniff: isMostlyText },
];

const EXT_HINT: Record<string, NoteFileKind[]> = {
  ".pdf": ["pdf"], ".png": ["png"], ".jpg": ["jpg"], ".jpeg": ["jpg"], ".webp": ["webp"],
  ".docx": ["docx"], ".pptx": ["pptx"], ".txt": ["txt"],
};

export interface SniffResult {
  kind: NoteFileKind;
  mimeType: string;
}

/**
 * Determine the real file type from its bytes. The declared MIME type and extension are only used
 * to disambiguate between docx/pptx (both are plain zips at the byte level) — they never grant trust
 * on their own, and sniff() always runs against the actual buffer.
 */
export function sniffFileType(buf: Buffer, declaredName: string): SniffResult | { error: string } {
  if (buf.length === 0) return { error: "The file is empty." };
  const ext = path.extname(declaredName).toLowerCase();
  const hinted = EXT_HINT[ext];

  // If the extension points at docx or pptx, and the bytes are a valid zip, trust the extension for
  // which of the two it is (we cannot tell from bytes alone without a full zip/XML parse).
  if (hinted?.length === 1 && (hinted[0] === "docx" || hinted[0] === "pptx") && isZip(buf)) {
    const rule = RULES.find((r) => r.kind === hinted[0])!;
    return { kind: rule.kind, mimeType: rule.mimeType };
  }

  for (const rule of RULES) {
    if (rule.kind === "docx" || rule.kind === "pptx") continue; // only reachable via the extension hint above
    // Plain text has no magic number — almost any binary garbage reads as "mostly text" over a short
    // sample. Require the .txt extension too, so a renamed file (e.g. "fake.pdf" full of prose) is
    // still rejected rather than silently accepted as a different type than the one offered.
    if (rule.kind === "txt" && ext !== ".txt") continue;
    if (rule.sniff(buf)) return { kind: rule.kind, mimeType: rule.mimeType };
  }
  return { error: "That file doesn't look like a supported PDF, Word, PowerPoint, text or image file." };
}

function fileNameFor(storageKey: string, kind: NoteFileKind) {
  return `${storageKey}.${kind}`;
}

/** Local-fs path for a note's file. Only meaningful when the note has no blobUrl. */
export function notePath(note: Pick<Note, "storageKey" | "fileKind">) {
  // storageKey is always a server-generated UUID (see saveNoteFile), never taken from a request,
  // so this can never be steered outside the upload directory.
  return path.join(uploadDir(), fileNameFor(note.storageKey, note.fileKind));
}

export interface SavedFile {
  storageKey: string;
  /** Present only when the file was stored in Vercel Blob. */
  blobUrl?: string;
}

export async function saveNoteFile(buf: Buffer, kind: NoteFileKind): Promise<SavedFile> {
  const storageKey = randomUUID();
  if (blobConfigured()) {
    const blob = await put(`notes/${fileNameFor(storageKey, kind)}`, buf, { access: "private", contentType: undefined });
    return { storageKey, blobUrl: blob.url };
  }
  const dir = uploadDir();
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, fileNameFor(storageKey, kind)), buf);
  return { storageKey };
}

export async function deleteNoteFile(note: Pick<Note, "storageKey" | "fileKind" | "blobUrl">) {
  if (note.blobUrl) {
    await del(note.blobUrl).catch(() => { /* already gone: deleting metadata should still succeed */ });
    return;
  }
  try {
    fs.unlinkSync(notePath(note));
  } catch {
    /* already gone: deleting metadata should still succeed */
  }
}

export async function readNoteFile(note: Pick<Note, "storageKey" | "fileKind" | "blobUrl">): Promise<Buffer> {
  if (note.blobUrl) {
    const result = await get(note.blobUrl, { access: "private" });
    if (!result?.stream) throw new Error("file missing");
    const chunks: Uint8Array[] = [];
    const reader = result.stream.getReader();
    for (let r = await reader.read(); !r.done; r = await reader.read()) chunks.push(r.value);
    return Buffer.concat(chunks);
  }
  return fs.readFileSync(notePath(note));
}

export interface CreateNoteInput {
  title: string;
  description?: string;
  fileName: string;
  storageKey: string;
  blobUrl?: string;
  fileKind: NoteFileKind;
  mimeType: string;
  size: number;
  uploadedBy: string;
  subjectId?: string;
  topicId?: string;
}

export function createNote(store: Store, input: CreateNoteInput, now: Date): Note {
  const note: Note = {
    id: `note-${now.getTime()}-${store.notes.length}`,
    title: input.title,
    description: input.description,
    fileName: input.fileName,
    storageKey: input.storageKey,
    blobUrl: input.blobUrl,
    fileKind: input.fileKind,
    mimeType: input.mimeType,
    size: input.size,
    uploadedBy: input.uploadedBy,
    subjectId: input.subjectId,
    topicId: input.topicId,
    classId: CLASS_ID,
    createdAt: now.toISOString(),
  };
  store.notes.push(note);
  return note;
}

/** Facilitators manage every note for their (single demo) class. */
export function listNotesForFacilitator(store: Store): Note[] {
  return [...store.notes].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** A student only sees notes published to their own cohort. */
export function listNotesForStudent(store: Store, classId: string): Note[] {
  return store.notes.filter((n) => n.classId === classId).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function getNote(store: Store, id: string): Note | undefined {
  return store.notes.find((n) => n.id === id);
}

export function deleteNote(store: Store, id: string): Note | undefined {
  const idx = store.notes.findIndex((n) => n.id === id);
  if (idx === -1) return undefined;
  const [removed] = store.notes.splice(idx, 1);
  return removed;
}

/** What the client is allowed to see. Never the storage key or blob URL — those locate the raw file. */
export type PublicNote = Omit<Note, "storageKey" | "blobUrl">;

export function toPublicNote(note: Note): PublicNote {
  const { storageKey: _storageKey, blobUrl: _blobUrl, ...rest } = note;
  return rest;
}
