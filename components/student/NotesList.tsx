"use client";

import { Download, FileImage, FileText, NotebookPen, Presentation } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { Skeleton } from "@/components/ui/Skeleton";
import type { NoteFileKind } from "@/lib/types";
import { useNotes } from "@/components/notes/useNotes";

const ICONS: Record<NoteFileKind, typeof FileText> = {
  pdf: FileText, docx: FileText, txt: FileText, pptx: Presentation, png: FileImage, jpg: FileImage, webp: FileImage,
};

function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

interface Props {
  subjects: Record<string, string>;
  topics: Record<string, string>;
}

export function NotesList({ subjects, topics }: Props) {
  const { notes, loading, error } = useNotes();

  if (loading) {
    return (
      <div className="grid gap-4 md:grid-cols-2">
        <Skeleton className="h-32 rounded-2xl" />
        <Skeleton className="h-32 rounded-2xl" />
      </div>
    );
  }

  if (error) return <Card><p className="t-body text-danger">{error}</p></Card>;

  if (notes.length === 0) {
    return (
      <Card padding="lg">
        <EmptyState
          icon={NotebookPen}
          title="No notes available yet"
          description="Your facilitator hasn't shared any learning materials yet. Check back later for study notes and resources."
        />
      </Card>
    );
  }

  return (
    <div className="grid gap-4 md:grid-cols-2">
      {notes.map((n) => {
        const Icon = ICONS[n.fileKind];
        return (
          <Card key={n.id} className="enter flex h-full flex-col">
            <div className="flex items-start justify-between gap-3">
              <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand"><Icon className="size-5" aria-hidden /></span>
              <span className="t-small shrink-0 uppercase tracking-wide text-faint">{n.fileKind}</span>
            </div>
            <h3 className="t-heading mt-3">{n.title}</h3>
            {n.description && <p className="t-small mt-1 flex-1">{n.description}</p>}
            <div className="mt-3 flex flex-wrap gap-1.5">
              {n.subjectId && subjects[n.subjectId] && <Badge tone="brand">{subjects[n.subjectId]}</Badge>}
              {n.topicId && topics[n.topicId] && <Badge tone="neutral">{topics[n.topicId]}</Badge>}
            </div>
            <div className="mt-4 flex items-center justify-between border-t border-line pt-3 text-sm">
              <span className="text-muted">{formatBytes(n.size)} · {formatDate(n.createdAt)}</span>
              <a href={`/api/notes/${n.id}/file`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 font-semibold text-brand">
                <Download className="size-4" aria-hidden /> Open
              </a>
            </div>
          </Card>
        );
      })}
    </div>
  );
}
