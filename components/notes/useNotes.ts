"use client";

import { useCallback, useEffect, useState } from "react";
import type { PublicNote } from "@/lib/notes";

export type { PublicNote };

interface State {
  notes: PublicNote[];
  loading: boolean;
  error: string;
}

/** Shared between the facilitator's management list and the student's Notes tab. */
export function useNotes() {
  const [state, setState] = useState<State>({ notes: [], loading: true, error: "" });

  const load = useCallback(async () => {
    setState((s) => ({ ...s, loading: true, error: "" }));
    try {
      const res = await fetch("/api/notes");
      const json = await res.json();
      if (!json.ok) { setState({ notes: [], loading: false, error: json.error ?? "Couldn't load notes." }); return; }
      setState({ notes: json.data.notes as PublicNote[], loading: false, error: "" });
    } catch {
      setState({ notes: [], loading: false, error: "Couldn't reach the server. Check your connection and try again." });
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const addNote = useCallback((note: PublicNote) => {
    setState((s) => ({ ...s, notes: [note, ...s.notes] }));
  }, []);

  const removeNote = useCallback((id: string) => {
    setState((s) => ({ ...s, notes: s.notes.filter((n) => n.id !== id) }));
  }, []);

  return { ...state, reload: load, addNote, removeNote };
}
