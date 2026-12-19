import { PageHeader } from "@/components/ui/PageHeader";
import { NotesList } from "@/components/student/NotesList";
import { requireUser } from "@/lib/auth";
import { getStore } from "@/lib/db";

export const metadata = { title: "Notes" };
export const dynamic = "force-dynamic";

export default async function NotesPage() {
  await requireUser("student");
  const store = await getStore();
  const subjects = Object.fromEntries(store.subjects.map((s) => [s.id, s.name]));
  const topics = Object.fromEntries(store.topics.map((t) => [t.id, t.name]));

  return (
    <div className="page py-8 lg:py-10">
      <PageHeader eyebrow="Notes" title="Learning Resources" description="Study materials your facilitator has shared with your class." />
      <NotesList subjects={subjects} topics={topics} />
    </div>
  );
}
