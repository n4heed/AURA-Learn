"use client";

import { Check, Lightbulb, RotateCcw, Sparkles, X } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { cn } from "@/lib/utils";

/**
 * "What do you want to learn?" — a student can name any concept, and AURA generates a short lesson
 * plus a few practice questions for it right here on the home page. Deliberately standalone: unlike
 * the fixed curriculum, this never touches mastery, struggle or unlocks — it's a quick way to look
 * something up, not a tracked topic. See lib/ai/explore.ts for why (no pre-authored content exists
 * for an arbitrary topic, so there's no adaptive engine to feed).
 */

interface ExploreQuestion { id: string; stem: string; options: string[] }
interface ExploreContent { sessionId: string; topic: string; lesson: string; questions: ExploreQuestion[] }
type Phase = "idle" | "loading" | "content" | "error";
const LETTERS = ["A", "B", "C", "D"];

async function api<T>(url: string, body: unknown): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  try {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const json = await res.json();
    return json.ok ? { ok: true, data: json.data as T } : { ok: false, error: json.error ?? "Something went wrong" };
  } catch {
    return { ok: false, error: "Couldn't reach AURA. Check your connection and try again." };
  }
}

export function ExploreTopicCard() {
  const [phase, setPhase] = useState<Phase>("idle");
  const [topicInput, setTopicInput] = useState("");
  const [error, setError] = useState("");
  const [content, setContent] = useState<ExploreContent | null>(null);
  const [index, setIndex] = useState(0);
  const [answer, setAnswer] = useState("");
  const [feedback, setFeedback] = useState<{ correct: boolean; correctAnswer: string; explanation: string } | null>(null);
  const [score, setScore] = useState({ right: 0, total: 0 });
  const [checking, setChecking] = useState(false);

  async function generate() {
    const topic = topicInput.trim();
    if (!topic) return;
    setPhase("loading");
    setError("");
    const r = await api<ExploreContent>("/api/explore", { topic });
    if (!r.ok) { setError(r.error); setPhase("error"); return; }
    setContent(r.data);
    setIndex(0);
    setAnswer("");
    setFeedback(null);
    setScore({ right: 0, total: 0 });
    setPhase("content");
  }

  async function checkAnswer() {
    if (!content || !answer || checking) return;
    setChecking(true);
    const q = content.questions[index];
    const r = await api<{ correct: boolean; correctAnswer: string; explanation: string }>("/api/explore/attempt", { sessionId: content.sessionId, questionId: q.id, answer });
    setChecking(false);
    if (!r.ok) { setError(r.error); setPhase("error"); return; }
    setFeedback(r.data);
    setScore((s) => ({ right: s.right + (r.data.correct ? 1 : 0), total: s.total + 1 }));
  }

  function nextQuestion() {
    setAnswer("");
    setFeedback(null);
    setIndex((i) => i + 1);
  }

  function reset() {
    setPhase("idle");
    setTopicInput("");
    setContent(null);
    setError("");
  }

  return (
    <Card className="enter space-y-4 border-brand/25 bg-brand-soft/30">
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand text-brand-on"><Sparkles className="size-5" aria-hidden /></span>
        <div className="min-w-0 flex-1">
          <p className="font-semibold">What do you want to learn?</p>
          <p className="t-small mt-0.5">Name any concept and AURA will put together a short lesson and a few practice questions — just for a quick look, separate from your tracked path.</p>
        </div>
      </div>

      {(phase === "idle" || phase === "loading") && (
        <form onSubmit={(e) => { e.preventDefault(); void generate(); }} className="flex flex-col gap-3 sm:flex-row">
          <input
            value={topicInput}
            onChange={(e) => setTopicInput(e.target.value)}
            disabled={phase === "loading"}
            placeholder="e.g. photosynthesis, Newton's third law, supply and demand…"
            className="h-12 w-full rounded-xl border border-line bg-surface px-4 text-[15px] outline-none transition placeholder:text-faint focus:border-brand focus:ring-4 focus:ring-brand/15"
          />
          <Button type="submit" size="md" loading={phase === "loading"} disabled={!topicInput.trim()} className="shrink-0">
            {phase === "loading" ? "Building it…" : "Generate"}
          </Button>
        </form>
      )}

      {phase === "error" && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-warn-soft px-3.5 py-2.5 text-sm">
          <span>{error}</span>
          <button type="button" onClick={reset} className="inline-flex items-center gap-1 font-semibold text-brand">
            <RotateCcw className="size-3.5" aria-hidden /> Try again
          </button>
        </div>
      )}

      {phase === "content" && content && (
        <div className="space-y-4 border-t border-line/60 pt-4">
          <div>
            <p className="t-eyebrow">{content.topic}</p>
            <p className="mt-1.5 text-[15px] leading-relaxed">{content.lesson}</p>
          </div>

          {index < content.questions.length ? (
            <div className="rounded-2xl border border-line bg-surface p-4">
              <p className="t-eyebrow mb-2">Question {index + 1} of {content.questions.length}</p>
              <p className="font-medium">{content.questions[index].stem}</p>
              <div role="radiogroup" aria-label="Answer options" className="mt-4 grid gap-2.5">
                {content.questions[index].options.map((opt, i) => {
                  const selected = answer === opt;
                  const revealed = !!feedback;
                  const isCorrect = revealed && opt === feedback.correctAnswer;
                  const isWrongPick = revealed && selected && !feedback.correct;
                  return (
                    <button
                      key={opt} type="button" role="radio" aria-checked={selected}
                      disabled={!!feedback}
                      onClick={() => setAnswer(opt)}
                      className={cn(
                        "flex min-h-12 items-center gap-3 rounded-xl border px-3.5 py-2.5 text-left text-sm transition active:scale-[0.99]",
                        isCorrect ? "border-success bg-success-soft" : isWrongPick ? "border-danger bg-danger-soft"
                          : selected ? "border-brand bg-brand-soft" : "border-line bg-surface hover:border-brand/40 hover:bg-subtle",
                      )}
                    >
                      <span aria-hidden className={cn("grid size-6 shrink-0 place-items-center rounded-md text-xs font-semibold", isCorrect ? "bg-success text-brand-on" : isWrongPick ? "bg-danger text-brand-on" : selected ? "bg-brand text-brand-on" : "bg-subtle text-muted")}>
                        {isCorrect ? <Check className="size-3.5" strokeWidth={3} /> : isWrongPick ? <X className="size-3.5" strokeWidth={3} /> : LETTERS[i]}
                      </span>
                      <span className="flex-1">{opt}</span>
                    </button>
                  );
                })}
              </div>

              {feedback ? (
                <div className="mt-4 space-y-3">
                  <p className={cn("flex items-center gap-2 text-sm font-semibold", feedback.correct ? "text-success" : "text-danger")}>
                    {feedback.correct ? <Check className="size-4" strokeWidth={3} /> : <X className="size-4" strokeWidth={3} />}
                    {feedback.correct ? "Correct" : "Not quite"}
                  </p>
                  <p className="text-sm text-muted">{feedback.explanation}</p>
                  <Button size="sm" onClick={nextQuestion}>{index + 1 < content.questions.length ? "Next question" : "See summary"}</Button>
                </div>
              ) : (
                <div className="mt-4 flex items-center justify-between gap-3">
                  <Button variant="ghost" size="sm" disabled iconLeft={<Lightbulb className="size-4" />}>Just a quick look — no hints here</Button>
                  <Button size="sm" onClick={() => void checkAnswer()} loading={checking} disabled={!answer}>Check answer</Button>
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-2xl border border-line bg-surface p-5 text-center">
              <p className="font-semibold">{score.right} of {score.total} correct</p>
              <p className="t-small mt-1">This was a quick look, not tracked on your path.</p>
            </div>
          )}

          <button type="button" onClick={reset} className="text-sm font-semibold text-brand">Try another topic</button>
        </div>
      )}
    </Card>
  );
}
