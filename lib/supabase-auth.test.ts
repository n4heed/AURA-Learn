import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const user = { id: "u-1", email: "Learner@Example.com", user_metadata: { full_name: "Learner", role: "student" } };

function replyWith(body: unknown) {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } })));
}

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_test";
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  delete process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
});

const signUp = async () => (await import("./supabase-auth")).signUpWithSupabase({ name: "Learner", email: "learner@example.com", password: "pw-irrelevant", role: "student" });

describe("signUpWithSupabase reads every shape the /signup endpoint returns", () => {
  it("confirmation off: a session at the top level signs the learner straight in", async () => {
    replyWith({ access_token: "t", token_type: "bearer", user });
    const r = await signUp();
    expect(r.session).not.toBeNull();
    expect(r.identity).toMatchObject({ id: "u-1", email: "learner@example.com" });
  });

  it("confirmation on: a bare user means 'check your email', not a crash", async () => {
    replyWith(user);
    const r = await signUp();
    expect(r.session).toBeNull();
    expect(r.identity.id).toBe("u-1");
  });

  it("still accepts the { user, session } wrapper shape", async () => {
    replyWith({ user, session: { access_token: "t", user } });
    const r = await signUp();
    expect(r.session).not.toBeNull();
  });

  it("rejects a reply with no user at all", async () => {
    replyWith({});
    await expect(signUp()).rejects.toThrow(/incomplete account/);
  });
});
