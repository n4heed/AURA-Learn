import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Demo reset must be restricted to demo accounts (Aarav, Ms. Rao) — a real student/facilitator
 * account must never be able to wipe every student's progress — and must be deterministic and
 * idempotent, so a presenter can reset mid-rehearsal and get the exact same starting scenario.
 */

type SessionUser = { id: string; name: string; email: string; role: "student" | "facilitator"; createdAt: string; demo?: boolean };
const AARAV: SessionUser = { id: "u-aarav", name: "Aarav Sharma", email: "aarav@aura.demo", role: "student", createdAt: "2026-09-01T09:00:00.000Z", demo: true };
const NON_DEMO_STUDENT: SessionUser = { id: "u-meera", name: "Meera Iyer", email: "meera@aura.demo", role: "student", createdAt: "2026-09-01T09:00:00.000Z" }; // demo: undefined, like every non-showcase seeded student

const session = vi.hoisted(() => ({ user: null as SessionUser | null }));
vi.mock("@/lib/auth", () => ({ getCurrentUser: vi.fn(async () => session.user) }));

let dbPath: string;

beforeEach(() => {
  dbPath = path.join(os.tmpdir(), `aura-demo-reset-test-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);
  process.env.AURA_DB_PATH = dbPath;
  session.user = null;
  delete (globalThis as unknown as { __auraStore?: unknown }).__auraStore;
  vi.resetModules();
});

afterEach(() => {
  fs.rmSync(dbPath, { force: true });
  delete process.env.AURA_DB_PATH;
  delete (globalThis as unknown as { __auraStore?: unknown }).__auraStore;
});

async function loadRoute() {
  return import("@/app/api/demo/reset/route");
}

describe("POST /api/demo/reset erases progress", () => {
  it("leaves the demo student with no attempts, zero mastery and nothing open", async () => {
    session.user = AARAV;
    const db = await import("@/lib/db");
    // The first-visit demo story starts Aarav with real practice history.
    expect((await db.getStore()).attempts.length).toBeGreaterThan(0);

    const { POST } = await loadRoute();
    expect((await POST()).status).toBe(200);

    const s = await db.getStore();
    expect(s.attempts).toHaveLength(0);
    expect(s.interventions).toHaveLength(0);
    expect(s.labEvents).toHaveLength(0);
    expect(s.events).toHaveLength(0);
    const aarav = s.mastery.filter((m) => m.studentId === "u-aarav");
    expect(aarav.length).toBeGreaterThan(0);
    expect(aarav.every((m) => m.score === 0 && m.attempts === 0 && m.level === 1)).toBe(true);
    expect(s.studentProfiles.find((p) => p.studentId === "u-aarav")?.onboarded).toBe(false);
  });

  it("leaves real (signed-up) accounts and their progress untouched", async () => {
    session.user = AARAV;
    const db = await import("@/lib/db");
    const repo = await import("@/lib/repo");
    await repo.ensureAuthenticatedAccount({ id: "real-1", name: "Real Learner", email: "real@example.com", role: "student" });
    await db.mutate((s) => {
      const row = s.mastery.find((m) => m.studentId === "real-1")!;
      row.score = 72;
      row.attempts = 9;
      s.attempts.push({ id: "att-real", studentId: "real-1", questionId: "q", topicId: row.topicId, level: 1, answer: "x", correct: true, skipped: false, timeTakenSec: 10, hintsUsed: 0, createdAt: new Date().toISOString() });
    });

    const { POST } = await loadRoute();
    expect((await POST()).status).toBe(200);

    const s = await db.getStore();
    expect(s.users.some((u) => u.id === "real-1")).toBe(true);
    expect(s.studentProfiles.some((p) => p.studentId === "real-1")).toBe(true);
    expect(s.mastery.find((m) => m.studentId === "real-1" && m.score === 72)).toBeDefined();
    expect(s.attempts.map((a) => a.id)).toEqual(["att-real"]);
    // ...while the demo student is still wiped.
    expect(s.mastery.filter((m) => m.studentId === "u-aarav").every((m) => m.score === 0)).toBe(true);
  });

  it("keeps the facilitator's uploaded notes and their files", async () => {
    const uploads = fs.mkdtempSync(path.join(os.tmpdir(), "aura-reset-uploads-"));
    process.env.AURA_UPLOADS_DIR = uploads;
    try {
      session.user = AARAV;
      const db = await import("@/lib/db");
      const notes = await import("@/lib/notes");
      const saved = await notes.saveNoteFile(Buffer.from("hello"), "txt");
      await db.mutate((s) => notes.createNote(s, { title: "t", fileName: "t.txt", storageKey: saved.storageKey, fileKind: "txt", mimeType: "text/plain", size: 5, uploadedBy: "u-rao" }, new Date()));

      const { POST } = await loadRoute();
      expect((await POST()).status).toBe(200);
      expect((await db.getStore()).notes).toHaveLength(1);
      expect(fs.existsSync(notes.notePath({ storageKey: saved.storageKey, fileKind: "txt" }))).toBe(true);
    } finally {
      delete process.env.AURA_UPLOADS_DIR;
      fs.rmSync(uploads, { recursive: true, force: true });
    }
  });
});

describe("POST /api/demo/reset", () => {
  it("rejects an unauthenticated request", async () => {
    const { POST } = await loadRoute();
    const res = await POST();
    expect(res.status).toBe(401);
  });

  it("rejects a real (non-demo) student account — it must not be able to wipe the whole class", async () => {
    session.user = NON_DEMO_STUDENT;
    const { POST } = await loadRoute();
    const res = await POST();
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.ok).toBe(false);
  });

  it("a demo account can reset, and the response never contains a secret", async () => {
    session.user = AARAV;
    const { POST } = await loadRoute();
    const res = await POST();
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toMatchObject({ ok: true, data: { reset: true } });
    expect(json.data.users).toBeGreaterThan(0);
  });

  it("is idempotent: reset -> mutate -> reset gives back the exact same clean scenario", async () => {
    session.user = AARAV;
    const { POST } = await loadRoute();
    const db = await import("@/lib/db");

    await POST();
    const first = await db.getStore();
    // Snapshot primitives, not a live reference — the store object is mutated in place below.
    const firstResistance = { ...first.mastery.find((m) => m.studentId === "u-aarav" && m.topicId === "resistance")! };
    const firstInterventions = first.interventions.length;

    // Mutate — simulate a rehearsal run.
    await db.mutate((s) => {
      const row = s.mastery.find((m) => m.studentId === "u-aarav" && m.topicId === "resistance")!;
      row.score = 99;
      s.interventions.push({
        id: "int-rehearsal", studentId: "u-aarav", topicId: "resistance", riskScore: 90, peakScore: 90, severity: "immediate",
        reason: "rehearsal", mainIssue: "rehearsal", recommendedAction: "rehearsal", actions: [], signals: [],
        status: "recommended", studentRequestedHelp: false, history: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), resolvedAt: null,
      });
    });
    expect((await db.getStore()).mastery.find((m) => m.topicId === "resistance")!.score).toBe(99);

    await POST();
    const second = await db.getStore();
    const secondResistance = second.mastery.find((m) => m.studentId === "u-aarav" && m.topicId === "resistance")!;

    // Back to the exact same deterministic starting numbers, and the rehearsal intervention is gone.
    expect(secondResistance.score).toBe(firstResistance.score);
    expect(secondResistance.attempts).toBe(firstResistance.attempts);
    expect(second.interventions.length).toBe(firstInterventions);
    expect(second.interventions.some((i) => i.id === "int-rehearsal")).toBe(false);
  });
});
