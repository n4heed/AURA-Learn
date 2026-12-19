import { PageHeader } from "@/components/ui/PageHeader";
import { NotesManager } from "@/components/facilitator/NotesManager";
import { requireUser } from "@/lib/auth";
import { getStore } from "@/lib/db";

export const metadata = { title: "Notes" };
export const dynamic = "force-dynamic";

export default async function FacilitatorNotesPage() {
  await requireUser("facilitator");
  const store = await getStore();
  const subjects = store.subjects.map((s) => ({ id: s.id, name: s.name }));
  const topics = store.topics.map((t) => ({ id: t.id, name: t.name, subjectId: t.subjectId }));

  return (
    <div className="page py-8 lg:py-10">
      <PageHeader
        eyebrow="Notes"
        title="Learning Resources"
        description="Share study materials with your class — they appear instantly in each student's own Notes tab."
      />
      <NotesManager subjects={subjects} topics={topics} />
    </div>
  );
}
