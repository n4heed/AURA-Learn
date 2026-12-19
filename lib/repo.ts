import { getStore } from "./db";
import type { Role, StudentProfile, User } from "./types";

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
