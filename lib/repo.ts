import { getStore, mutate } from "./db";
import { CLASS_ID } from "./seed";
import type { Mastery, Role, StudentProfile, Store, User } from "./types";

/** Thin read helpers over the store. Feature code should prefer these over touching the store directly. */

export async function getUserById(id: string): Promise<User | undefined> {
  return (await getStore()).users.find((u) => u.id === id);
}

export async function getStudentProfile(studentId: string): Promise<StudentProfile | undefined> {
  return (await getStore()).studentProfiles.find((p) => p.studentId === studentId);
}

export async function listDemoAccounts(): Promise<User[]> {
  return (await getStore()).users.filter((u) => u.demo);
}

export async function listUsersByRole(role: Role): Promise<User[]> {
  return (await getStore()).users.filter((u) => u.role === role);
}

export interface AuthenticatedAccount {
  id: string;
  name: string;
  email: string;
  role: Role;
}

/**
 * Add a verified Supabase account to AURA's existing learning store on first sign-in.
 * The curriculum, mastery engine and demo data remain deliberately local to this prototype;
 * this only gives a real account its own blank, ready-to-learn state.
 */
export function ensureAccountInStore(store: Store, account: AuthenticatedAccount): User {
  let user = store.users.find((candidate) => candidate.id === account.id);
  if (!user) {
    user = {
      id: account.id,
      name: account.name,
      email: account.email,
      role: account.role,
      ...(account.role === "student" ? { grade: 9 } : {}),
      createdAt: new Date().toISOString(),
    };
    store.users.push(user);
  } else if (!user.demo) {
    // A role is set when the account is first provisioned and never changed from browser metadata.
    user.name = account.name;
    user.email = account.email;
  }

  if (account.role === "student") {
    if (!store.studentProfiles.some((profile) => profile.studentId === account.id)) {
      const profile: StudentProfile = {
        studentId: account.id,
        onboarded: false,
        learningPace: 70,
        confidence: 70,
        engagement: 70,
        interests: [],
        // AURA has one class; joining it is what lets a new student see the facilitator's notes.
        classId: CLASS_ID,
      };
      store.studentProfiles.push(profile);
    }
    for (const topic of store.topics) {
      if (!store.mastery.some((row) => row.studentId === account.id && row.topicId === topic.id)) {
        const row: Mastery = {
          studentId: account.id,
          topicId: topic.id,
          score: 0,
          attempts: 0,
          accuracy: 0,
          lastActivity: null,
          level: 1,
          levelChangedAt: new Date().toISOString(),
        };
        store.mastery.push(row);
      }
    }
  }
  return user;
}

/** Persist a verified external account before entering the role-protected AURA experience. */
export async function ensureAuthenticatedAccount(account: AuthenticatedAccount): Promise<User> {
  return mutate((store) => ensureAccountInStore(store, account));
}
