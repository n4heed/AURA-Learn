"use client";

import { Download, FileImage, FileText, PlusCircle, Presentation, Trash2, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Card, CardHeader } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/Input";
import { Modal } from "@/components/ui/Modal";
import { Skeleton } from "@/components/ui/Skeleton";
import { useToast } from "@/components/ui/Toast";
import type { NoteFileKind } from "@/lib/types";
import { useNotes, type PublicNote } from "@/components/notes/useNotes";

const ICONS: Record<NoteFileKind, typeof FileText> = {
  pdf: FileText, docx: FileText, txt: FileText, pptx: Presentation, png: FileImage, jpg: FileImage, webp: FileImage,
};

const ACCEPT = ".pdf,.docx,.pptx,.txt,.png,.jpg,.jpeg,.webp";

function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

interface Props {
  subjects: { id: string; name: string }[];
  topics: { id: string; name: string; subjectId: string }[];
}

export function NotesManager({ subjects, topics }: Props) {
  const { notes, loading, error, addNote, removeNote } = useNotes();
  const toast = useToast();
  const [uploadOpen, setUploadOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<PublicNote | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [formError, setFormError] = useState("");
  const [subjectId, setSubjectId] = useState("");
  const formRef = useRef<HTMLFormElement>(null);

  async function handleUpload(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submitting) return; // guards against a double-click submitting the same file twice
    const form = e.currentTarget;
    const fd = new FormData(form);
    if (!fd.get("title")?.toString().trim()) { setFormError("Title is required."); return; }
    if (!(fd.get("file") instanceof File) || (fd.get("file") as File).size === 0) { setFormError("Choose a file to upload."); return; }

    setSubmitting(true);
    setFormError("");
    try {
      const res = await fetch("/api/notes", { method: "POST", body: fd });
      const json = await res.json();
      if (!json.ok) { setFormError(json.error ?? "Upload failed."); return; }
      addNote(json.data.note);
      toast.success("Note uploaded", `"${json.data.note.title}" is now visible to your class.`);
      setUploadOpen(false);
      form.reset();
      setSubjectId("");
    } catch {
      setFormError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDelete() {
    if (!confirmDelete || deleting) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/notes/${confirmDelete.id}`, { method: "DELETE" });
      const json = await res.json();
      if (!json.ok) { toast.error("Couldn't delete", json.error ?? "Try again."); return; }
      removeNote(confirmDelete.id);
      toast.success("Note deleted");
      setConfirmDelete(null);
    } catch {
      toast.error("Couldn't reach the server");
    } finally {
      setDeleting(false);
    }
  }

  const topicOptions = subjectId ? topics.filter((t) => t.subjectId === subjectId) : topics;

  return (
    <div className="space-y-6">
      <div className="flex justify-end">
        <Button iconLeft={<PlusCircle className="size-4" />} onClick={() => setUploadOpen(true)}>Upload notes</Button>
      </div>

      {loading ? (
        <div className="grid gap-4">
          <Skeleton className="h-28 rounded-2xl" />
          <Skeleton className="h-28 rounded-2xl" />
        </div>
      ) : error ? (
        <Card><p className="t-body text-danger">{error}</p></Card>
      ) : notes.length === 0 ? (
        <Card padding="lg">
          <EmptyState
            icon={Upload}
            title="No notes uploaded yet"
            description="Share your first study material — it will appear here and in every student's Notes tab."
            action={<Button iconLeft={<PlusCircle className="size-4" />} onClick={() => setUploadOpen(true)}>Upload notes</Button>}
          />
        </Card>
      ) : (
        <div className="grid gap-4">
          {notes.map((n) => {
            const Icon = ICONS[n.fileKind];
            return (
              <Card key={n.id} className="flex flex-wrap items-start gap-4">
                <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand"><Icon className="size-5" aria-hidden /></span>
                <div className="min-w-0 flex-1">
                  <h3 className="t-heading truncate">{n.title}</h3>
                  {n.description && <p className="t-small mt-0.5 line-clamp-2">{n.description}</p>}
                  <p className="t-small mt-1.5 uppercase tracking-wide text-faint">
                    {n.fileKind} · {formatBytes(n.size)} · {formatDate(n.createdAt)}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <a
                    href={`/api/notes/${n.id}/file`} target="_blank" rel="noopener noreferrer"
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-sm font-medium transition hover:bg-subtle"
                  >
                    <Download className="size-4" aria-hidden /> Open
                  </a>
                  <Button variant="ghost" size="sm" aria-label={`Delete ${n.title}`} onClick={() => setConfirmDelete(n)} iconLeft={<Trash2 className="size-4" />} />
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <Modal open={uploadOpen} onClose={() => { setUploadOpen(false); setFormError(""); }} title="Upload a note" description="Share one document with your class.">
        <form ref={formRef} onSubmit={handleUpload} className="space-y-4">
          <Input name="title" label="Title" placeholder="e.g. Ohm's Law — summary sheet" required maxLength={160} />
          <div>
            <label htmlFor="note-description" className="mb-1.5 block text-sm font-medium">Description <span className="font-normal text-faint">Optional</span></label>
            <textarea
              id="note-description" name="description" rows={3} maxLength={2000}
              className="w-full rounded-xl border border-line bg-surface px-4 py-3 text-[15px] outline-none transition placeholder:text-faint focus:border-brand focus:ring-4 focus:ring-brand/15"
              placeholder="What this covers, and when to use it"
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="note-subject" className="mb-1.5 block text-sm font-medium">Subject <span className="font-normal text-faint">Optional</span></label>
              <select
                id="note-subject" name="subjectId" value={subjectId} onChange={(e) => setSubjectId(e.target.value)}
                className="h-12 w-full rounded-xl border border-line bg-surface px-4 text-[15px] outline-none transition focus:border-brand focus:ring-4 focus:ring-brand/15"
              >
                <option value="">None</option>
                {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="note-topic" className="mb-1.5 block text-sm font-medium">Topic <span className="font-normal text-faint">Optional</span></label>
              <select
                id="note-topic" name="topicId" defaultValue=""
                className="h-12 w-full rounded-xl border border-line bg-surface px-4 text-[15px] outline-none transition focus:border-brand focus:ring-4 focus:ring-brand/15"
              >
                <option value="">None</option>
                {topicOptions.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </div>
          </div>
          <div>
            <label htmlFor="note-file" className="mb-1.5 block text-sm font-medium">File</label>
            <input
              id="note-file" name="file" type="file" accept={ACCEPT} required
              className="block w-full text-sm file:mr-3 file:rounded-xl file:border-0 file:bg-brand-soft file:px-3.5 file:py-2 file:text-sm file:font-semibold file:text-brand"
            />
            <p className="t-small mt-1.5">PDF, Word, PowerPoint, text or image. Up to 10 MB.</p>
          </div>
          {formError && <p className="text-sm font-medium text-danger">{formError}</p>}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="secondary" onClick={() => setUploadOpen(false)} disabled={submitting}>Cancel</Button>
            <Button type="submit" loading={submitting}>Upload</Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={!!confirmDelete} onClose={() => setConfirmDelete(null)} title="Delete this note?"
        description={confirmDelete ? `"${confirmDelete.title}" will be removed for every student. This can't be undone.` : undefined}
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmDelete(null)} disabled={deleting}>Cancel</Button>
            <Button variant="danger" onClick={() => void handleDelete()} loading={deleting}>Delete</Button>
          </>
        }
      />
    </div>
  );
}
