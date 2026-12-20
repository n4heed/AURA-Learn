import fs from "node:fs";
import path from "node:path";
import { Redis } from "@upstash/redis";
import { buildBlankSeed, buildSeed, CLASS_ID, SEED_VERSION } from "./seed";
import type { Store } from "./types";

/**
 * The store: a Redis-backed JSON blob in production (Vercel's serverless functions have no
 * writable, shared filesystem), a file on disk everywhere else (local dev, or any host with a
 * normal persistent process). Which one is active is decided purely by whether KV_REST_API_URL /
 * KV_REST_API_TOKEN are set — feature code never knows or cares which backend it's talking to.
 *
 * All access goes through getStore / mutate / resetStore so the storage engine can be swapped
 * again later without touching feature code.
 */

const DB_PATH = process.env.AURA_DB_PATH
  ? path.resolve(process.env.AURA_DB_PATH)
  : path.join(process.cwd(), "data", "store.json");

const REDIS_KEY = "aura:store";

const globalForDb = globalThis as unknown as { __auraStore?: Store; __auraRedis?: Redis | null };

function getRedis(): Redis | null {
  if (globalForDb.__auraRedis !== undefined) return globalForDb.__auraRedis;
  const url = process.env.KV_REST_API_URL;
  const token = process.env.KV_REST_API_TOKEN;
  globalForDb.__auraRedis = url && token ? new Redis({ url, token }) : null;
  return globalForDb.__auraRedis;
}

/**
 * Add any collection introduced after a store was first written, without touching SEED_VERSION.
 * Bumping that version would wipe students' real progress just to backfill one empty array —
 * this keeps old stores loadable as new fields are added to the Store type.
 */
function normalize(store: Store): Store {
  if (!Array.isArray(store.notes)) store.notes = [];
  // Accounts created before real students joined the class were parked in "self-guided", where
  // they could not see the facilitator's notes.
  for (const p of store.studentProfiles) if (p.classId === "self-guided") p.classId = CLASS_ID;
  return store;
}

async function persist(store: Store): Promise<void> {
  const redis = getRedis();
  if (redis) {
    await redis.set(REDIS_KEY, store);
    return;
  }
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  const tmp = `${DB_PATH}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2), "utf8");
  fs.renameSync(tmp, DB_PATH);
}

async function load(): Promise<Store> {
  const redis = getRedis();
  if (redis) {
    const parsed = await redis.get<Store>(REDIS_KEY).catch(() => null);
    if (parsed && parsed.version === SEED_VERSION) return normalize(parsed);
    const fresh = buildSeed(new Date());
    await persist(fresh);
    return fresh;
  }

  try {
    const raw = fs.readFileSync(DB_PATH, "utf8");
    const parsed = JSON.parse(raw) as Store;
    if (parsed.version === SEED_VERSION) return normalize(parsed);
  } catch {
    /* missing or corrupt file: fall through and reseed */
  }
  const fresh = buildSeed(new Date());
  await persist(fresh);
  return fresh;
}

/**
 * Current store. Treat as read-only; use mutate() to change data.
 *
 * On Redis this always re-fetches — other serverless instances may have written since the last
 * call, so an in-memory cache here would silently serve stale data. On the local-file fallback,
 * a single long-running process is the only writer, so the in-memory cache is safe and keeps
 * every read off disk.
 */
export async function getStore(): Promise<Store> {
  if (getRedis()) return load();
  if (!globalForDb.__auraStore) globalForDb.__auraStore = await load();
  return globalForDb.__auraStore;
}

/**
 * Apply a change and persist it. The updater may mutate the draft in place.
 *
 * There is no cross-request locking in either backend: a true concurrent read-modify-write race
 * (two requests mutating the same store at the same instant) can still lose an update, same as
 * the original single-file design. Acceptable for this app's traffic; a real multi-writer
 * workload would need an actual transactional store.
 */
export async function mutate<T>(updater: (draft: Store) => T): Promise<T> {
  const store = await getStore();
  const result = updater(store);
  await persist(store);
  return result;
}

/**
 * Erase the demo class's progress (Aarav, Ms. Rao and the seeded classmates). Real accounts that
 * signed up through Supabase keep everything they have done, and notes the facilitator uploaded
 * are teaching material, not progress, so they survive too.
 */
export async function resetStore(): Promise<Store> {
  const current = await getStore();
  const fresh = buildBlankSeed(new Date());
  const demoIds = new Set(fresh.users.map((u) => u.id));
  const real = (id: string) => !demoIds.has(id);
  fresh.users.push(...current.users.filter((u) => real(u.id)));
  fresh.studentProfiles.push(...current.studentProfiles.filter((p) => real(p.studentId)));
  fresh.mastery.push(...current.mastery.filter((m) => real(m.studentId)));
  fresh.attempts = current.attempts.filter((a) => real(a.studentId));
  fresh.interventions = current.interventions.filter((i) => real(i.studentId));
  fresh.labEvents = current.labEvents.filter((l) => real(l.studentId));
  fresh.events = current.events.filter((e) => real(e.studentId));
  fresh.serves = current.serves.filter((s) => real(s.studentId));
  fresh.notes = current.notes;
  if (!getRedis()) globalForDb.__auraStore = fresh;
  await persist(fresh);
  return fresh;
}

export async function dbHealth() {
  const s = await getStore();
  return {
    engine: getRedis() ? "redis" : "json-file",
    path: getRedis() ? undefined : DB_PATH,
    version: s.version,
    counts: { users: s.users.length, topics: s.topics.length, questions: s.questions.length, attempts: s.attempts.length },
  };
}
