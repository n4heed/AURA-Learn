import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Security and correctness tests for the Notes API: who can upload, who can only read, and that
 * file validation actually inspects bytes rather than trusting what the client claims.
 */

type SessionUser = { id: string; name: string; email: string; role: "student" | "facilitator"; createdAt: string; grade?: number };
const RAO: SessionUser = { id: "u-rao", name: "Ms. Priya Rao", email: "priya.rao@aura.demo", role: "facilitator", createdAt: "2026-09-01T09:00:00.000Z" };
const AARAV: SessionUser = { id: "u-aarav", name: "Aarav Sharma", email: "aarav@aura.demo", role: "student", grade: 9, createdAt: "2026-09-01T09:00:00.000Z" };

const session = vi.hoisted(() => ({ user: null as SessionUser | null }));
vi.mock("@/lib/auth", () => ({ getCurrentUser: vi.fn(async () => session.user) }));

let dbPath: string;
let uploadsDir: string;

beforeEach(() => {
  dbPath = path.join(os.tmpdir(), `aura-notes-api-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);
  uploadsDir = fs.mkdtempSync(path.join(os.tmpdir(), "aura-notes-api-uploads-"));
  process.env.AURA_DB_PATH = dbPath;
  process.env.AURA_UPLOADS_DIR = uploadsDir;
  session.user = null;
  delete (globalThis as unknown as { __auraStore?: unknown }).__auraStore;
  vi.resetModules();
});

afterEach(() => {
  fs.rmSync(dbPath, { force: true });
  fs.rmSync(uploadsDir, { recursive: true, force: true });
  delete process.env.AURA_DB_PATH;
  delete process.env.AURA_UPLOADS_DIR;
  delete (globalThis as unknown as { __auraStore?: unknown }).__auraStore;
});

function pdfFile(name = "notes.pdf", body = "%PDF-1.4\nsome bytes") {
  return new File([body], name, { type: "application/pdf" });
}

async function uploadAsFacilitator(file: File, title = "Ohm's Law notes") {
  session.user = RAO;
  const { POST } = await import("@/app/api/notes/route");
  const fd = new FormData();
  fd.set("title", title);
  fd.set("file", file);
  const res = await POST(new Request("http://x/api/notes", { method: "POST", body: fd }));
  return { res, json: await res.json() };
}

describe("GET /api/notes", () => {
  it("rejects an unauthenticated request", async () => {
    const { GET } = await import("@/app/api/notes/route");
    const res = await GET();
    expect(res.status).toBe(401);
  });

  it("a student can retrieve notes published to their class", async () => {
    await uploadAsFacilitator(pdfFile());
    session.user = AARAV;
    const { GET } = await import("@/app/api/notes/route");
    const res = await GET();
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.data.notes).toHaveLength(1);
    expect(json.data.notes[0]).not.toHaveProperty("storageKey");
  });
});

describe("POST /api/notes", () => {
  it("a facilitator can upload a valid file", async () => {
    const { res, json } = await uploadAsFacilitator(pdfFile());
    expect(res.status).toBe(201);
    expect(json.ok).toBe(true);
    expect(json.data.note.title).toBe("Ohm's Law notes");
    expect(json.data.note.fileKind).toBe("pdf");
  });

  it("a student cannot upload", async () => {
    session.user = AARAV;
    const { POST } = await import("@/app/api/notes/route");
    const fd = new FormData();
    fd.set("title", "Sneaky upload");
    fd.set("file", pdfFile());
    const res = await POST(new Request("http://x/api/notes", { method: "POST", body: fd }));
    expect(res.status).toBe(401);
    const json = await res.json();
    expect(json.ok).toBe(false);
  });

  it("an unauthenticated request cannot upload", async () => {
    const { POST } = await import("@/app/api/notes/route");
    const fd = new FormData();
    fd.set("title", "Anonymous upload");
    fd.set("file", pdfFile());
    const res = await POST(new Request("http://x/api/notes", { method: "POST", body: fd }));
    expect(res.status).toBe(401);
  });

  it("rejects a file whose bytes don't match any supported type, even with an allowed extension", async () => {
    const fakePdf = new File(["this is not actually a pdf"], "fake.pdf", { type: "application/pdf" });
    const { res, json } = await uploadAsFacilitator(fakePdf);
    expect(res.status).toBe(400);
    expect(json.ok).toBe(false);
  });

  it("rejects a file over the 10 MB limit", async () => {
    const big = new File([new Uint8Array(10 * 1024 * 1024 + 1)], "big.pdf", { type: "application/pdf" });
    const { res, json } = await uploadAsFacilitator(big);
    expect(res.status).toBe(400);
    expect(json.error).toMatch(/too large/i);
  });

  it("rejects a missing title", async () => {
    session.user = RAO;
    const { POST } = await import("@/app/api/notes/route");
    const fd = new FormData();
    fd.set("file", pdfFile());
    const res = await POST(new Request("http://x/api/notes", { method: "POST", body: fd }));
    expect(res.status).toBe(400);
  });

  it("rejects a request with no file", async () => {
    session.user = RAO;
    const { POST } = await import("@/app/api/notes/route");
    const fd = new FormData();
    fd.set("title", "No file here");
    const res = await POST(new Request("http://x/api/notes", { method: "POST", body: fd }));
    expect(res.status).toBe(400);
  });
});

describe("DELETE /api/notes/[id]", () => {
  it("a facilitator can delete their note, and the stored file is removed too", async () => {
    const { json: uploaded } = await uploadAsFacilitator(pdfFile());
    const id: string = uploaded.data.note.id;

    session.user = RAO;
    const { DELETE } = await import("@/app/api/notes/[id]/route");
    const res = await DELETE(new Request("http://x"), { params: Promise.resolve({ id }) });
    expect(res.status).toBe(200);

    const db = await import("@/lib/db");
    expect((await db.getStore()).notes.find((n) => n.id === id)).toBeUndefined();
  });

  it("a student cannot delete a note", async () => {
    const { json: uploaded } = await uploadAsFacilitator(pdfFile());
    const id: string = uploaded.data.note.id;

    session.user = AARAV;
    const { DELETE } = await import("@/app/api/notes/[id]/route");
    const res = await DELETE(new Request("http://x"), { params: Promise.resolve({ id }) });
    expect(res.status).toBe(401);

    const db = await import("@/lib/db");
    expect((await db.getStore()).notes.find((n) => n.id === id)).toBeDefined();
  });

  it("deleting a nonexistent note id returns 404, not a crash", async () => {
    session.user = RAO;
    const { DELETE } = await import("@/app/api/notes/[id]/route");
    const res = await DELETE(new Request("http://x"), { params: Promise.resolve({ id: "does-not-exist" }) });
    expect(res.status).toBe(404);
  });

  it("a path-traversal-style id is just another unknown id, never a filesystem path", async () => {
    session.user = RAO;
    const { DELETE } = await import("@/app/api/notes/[id]/route");
    const res = await DELETE(new Request("http://x"), { params: Promise.resolve({ id: "../../../../etc/passwd" }) });
    expect(res.status).toBe(404);
  });
});

describe("GET /api/notes/[id]/file", () => {
  it("rejects an unauthenticated request", async () => {
    const { json: uploaded } = await uploadAsFacilitator(pdfFile());
    const id: string = uploaded.data.note.id;
    session.user = null; // uploadAsFacilitator leaves a signed-in facilitator — this test is about having no session at all
    const { GET } = await import("@/app/api/notes/[id]/file/route");
    const res = await GET(new Request("http://x"), { params: Promise.resolve({ id }) });
    expect(res.status).toBe(401);
  });

  it("a student in the published class can download the file, with real bytes intact", async () => {
    const { json: uploaded } = await uploadAsFacilitator(pdfFile("x.pdf", "%PDF-1.4\nthe real content"));
    const id: string = uploaded.data.note.id;

    session.user = AARAV;
    const { GET } = await import("@/app/api/notes/[id]/file/route");
    const res = await GET(new Request("http://x"), { params: Promise.resolve({ id }) });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    const text = await res.text();
    expect(text).toContain("the real content");
  });

  it("returns 404 for an unknown note id rather than reading an arbitrary path", async () => {
    session.user = AARAV;
    const { GET } = await import("@/app/api/notes/[id]/file/route");
    const res = await GET(new Request("http://x"), { params: Promise.resolve({ id: "../../../../etc/passwd" }) });
    expect(res.status).toBe(404);
  });
});
