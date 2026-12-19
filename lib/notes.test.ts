import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildSeed } from "./seed";
import {
  createNote, deleteNote, deleteNoteFile, getNote, listNotesForFacilitator, listNotesForStudent,
  notePath, saveNoteFile, sniffFileType, toPublicNote, uploadDir,
} from "./notes";
import type { Store } from "./types";

describe("sniffFileType: never trusts the browser, only the bytes", () => {
  it("accepts a real PDF", () => {
    const buf = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.from("rest of a pdf")]);
    const r = sniffFileType(buf, "report.pdf");
    expect(r).toMatchObject({ kind: "pdf", mimeType: "application/pdf" });
  });

  it("accepts a real PNG regardless of what the filename claims", () => {
    const buf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const r = sniffFileType(buf, "totally-a-pdf.pdf");
    expect(r).toMatchObject({ kind: "png" });
  });

  it("rejects a renamed executable pretending to be a PDF", () => {
    const buf = Buffer.from("MZ\x90\x00this is not a pdf at all");
    const r = sniffFileType(buf, "notes.pdf");
    expect("error" in r).toBe(true);
  });

  it("rejects an empty file", () => {
    const r = sniffFileType(Buffer.alloc(0), "empty.pdf");
    expect("error" in r).toBe(true);
  });

  it("accepts a zip-structured file named .docx", () => {
    const buf = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]);
    const r = sniffFileType(buf, "homework.docx");
    expect(r).toMatchObject({ kind: "docx" });
  });

  it("accepts plain text", () => {
    const r = sniffFileType(Buffer.from("Just some study notes about Ohm's Law."), "notes.txt");
    expect(r).toMatchObject({ kind: "txt" });
  });
});

describe("note data layer", () => {
  let store: Store;
  const now = new Date("2026-10-01T10:00:00.000Z");

  beforeEach(() => {
    store = buildSeed(now);
  });

  it("creates a note and lists it for the facilitator", () => {
    const note = createNote(store, {
      title: "Ohm's Law summary", fileName: "ohms-law.pdf", storageKey: "key-1", fileKind: "pdf",
      mimeType: "application/pdf", size: 1234, uploadedBy: "u-rao",
    }, now);
    expect(listNotesForFacilitator(store)).toHaveLength(1);
    expect(getNote(store, note.id)?.title).toBe("Ohm's Law summary");
  });

  it("publishes a note to the student's own class", () => {
    createNote(store, {
      title: "Titration guide", fileName: "titration.txt", storageKey: "key-2", fileKind: "txt",
      mimeType: "text/plain", size: 10, uploadedBy: "u-rao",
    }, now);
    const studentClassId = store.studentProfiles.find((p) => p.studentId === "u-aarav")!.classId;
    expect(listNotesForStudent(store, studentClassId)).toHaveLength(1);
    expect(listNotesForStudent(store, "some-other-class")).toHaveLength(0);
  });

  it("deletes a note by id and leaves everything else untouched", () => {
    const note = createNote(store, {
      title: "Temp", fileName: "temp.txt", storageKey: "key-3", fileKind: "txt",
      mimeType: "text/plain", size: 10, uploadedBy: "u-rao",
    }, now);
    const otherCount = store.attempts.length;
    const removed = deleteNote(store, note.id);
    expect(removed?.id).toBe(note.id);
    expect(getNote(store, note.id)).toBeUndefined();
    expect(store.attempts.length).toBe(otherCount);
  });

  it("deleting an unknown id is a no-op, not a throw", () => {
    expect(deleteNote(store, "does-not-exist")).toBeUndefined();
  });

  it("never exposes the storage key to the client", () => {
    const note = createNote(store, {
      title: "Secret path check", fileName: "f.txt", storageKey: "super-secret-key", fileKind: "txt",
      mimeType: "text/plain", size: 1, uploadedBy: "u-rao",
    }, now);
    const pub = toPublicNote(note);
    expect(pub).not.toHaveProperty("storageKey");
  });
});

describe("file storage", () => {
  let tmpRoot: string;

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aura-notes-fs-"));
    process.env.AURA_UPLOADS_DIR = tmpRoot;
  });

  afterEach(() => {
    delete process.env.AURA_UPLOADS_DIR;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it("saves a file under a random id, not the original filename, and it can be deleted safely", async () => {
    const saved = await saveNoteFile(Buffer.from("hello"), "txt");
    const note = { storageKey: saved.storageKey, fileKind: "txt" as const, blobUrl: saved.blobUrl };
    expect(fs.existsSync(notePath(note))).toBe(true);
    expect(notePath(note).startsWith(uploadDir())).toBe(true);
    await deleteNoteFile(note);
    expect(fs.existsSync(notePath(note))).toBe(false);
  });

  it("deleting a file that is already gone does not throw", async () => {
    await deleteNoteFile({ storageKey: "never-existed", fileKind: "txt" }); // would reject and fail the test otherwise
  });
});
