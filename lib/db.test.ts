import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildSeed, SEED_VERSION } from "./seed";

/**
 * The Notes feature added a `notes` collection to the Store type. Existing persisted stores on
 * disk predate that field and were never given a chance to reseed for it, since SEED_VERSION did
 * not change (bumping it would wipe every student's real progress just to backfill one empty
 * array — see lib/db.ts#normalize). This proves a legacy file loads intact, gets `notes: []`
 * added in memory, and nothing else is reset or rebuilt.
 */

let dbPath: string;

beforeEach(() => {
  dbPath = path.join(os.tmpdir(), `aura-db-migration-test-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);
  process.env.AURA_DB_PATH = dbPath;
  delete (globalThis as unknown as { __auraStore?: unknown }).__auraStore;
  vi.resetModules();
});

afterEach(() => {
  fs.rmSync(dbPath, { force: true });
  delete process.env.AURA_DB_PATH;
  delete (globalThis as unknown as { __auraStore?: unknown }).__auraStore;
});

describe("store migration: a pre-Notes store on disk", () => {
  it("loads intact, with notes backfilled to an empty array, without reseeding", async () => {
    const seeded = buildSeed(new Date("2026-09-15T00:00:00.000Z"));
    expect(seeded.version).toBe(SEED_VERSION);

    // Simulate a store written before the Notes collection existed: same version, no `notes` key.
    const legacy = { ...seeded } as Partial<typeof seeded>;
    delete legacy.notes;
    // Mark one record so we can tell "preserved" apart from "freshly reseeded" (seed data is deterministic).
    legacy.mastery = legacy.mastery!.map((m) => (m.topicId === "resistance" ? { ...m, score: 77 } : m));
    fs.writeFileSync(dbPath, JSON.stringify(legacy), "utf8");

    const db = await import("./db");
    const store = await db.getStore();

    expect(Array.isArray(store.notes)).toBe(true);
    expect(store.notes).toHaveLength(0);
    // Untouched: same attempt count and the marker we injected, not the fresh seed's default.
    expect(store.attempts.length).toBe(seeded.attempts.length);
    expect(store.mastery.find((m) => m.topicId === "resistance")?.score).toBe(77);
    expect(store.users.length).toBe(seeded.users.length);
  });

  it("moves accounts parked in the old 'self-guided' group into the class, so they see its notes", async () => {
    const seeded = buildSeed(new Date("2026-09-15T00:00:00.000Z"));
    seeded.studentProfiles.push({ studentId: "real-1", onboarded: true, learningPace: 70, confidence: 70, engagement: 70, interests: [], classId: "self-guided" });
    fs.writeFileSync(dbPath, JSON.stringify(seeded), "utf8");

    const db = await import("./db");
    const { CLASS_ID } = await import("./seed");
    const store = await db.getStore();
    expect(store.studentProfiles.find((p) => p.studentId === "real-1")?.classId).toBe(CLASS_ID);
  });

  it("puts a newly signed-up student in the class", async () => {
    const repo = await import("./repo");
    const { CLASS_ID } = await import("./seed");
    await repo.ensureAuthenticatedAccount({ id: "real-2", name: "New", email: "new@example.com", role: "student" });
    expect((await repo.getStudentProfile("real-2"))?.classId).toBe(CLASS_ID);
  });

  it("a fresh store (no file yet) is seeded with an empty notes collection", async () => {
    const db = await import("./db");
    const store = await db.getStore();
    expect(store.notes).toEqual([]);
  });
});
