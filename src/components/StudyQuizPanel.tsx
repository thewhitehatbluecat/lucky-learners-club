"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  BookOpen,
  Brain,
  CheckCircle2,
  Clock,
  Eye,
  FileText,
  Flame,
  Plus,
  Sparkles,
  Trash2,
  XCircle,
} from "lucide-react";
import CitationChip from "./CitationChip";
import MarkdownContent from "./MarkdownContent";
import ReadAloudBar from "./ReadAloudBar";
import {
  computeNextSm2,
  formatIntervalLabel,
  isCardDue,
  parseQuestionSrs,
  summarizeReviewStats,
  type Sm2Rating,
} from "@/lib/spaced-repetition";

export interface StudioQuestion {
  id: string;
  space_id: string;
  question_type: string;
  prompt: string;
  options_json: string;
  correct_answer: string | null;
  option_explanations_json: string;
  in_missed_queue: number;
  supporting_evidence_id: string | null;
  supporting_source_id: string | null;
}

export interface StudioAttempt {
  id: string;
  question_id: string;
  submitted_answer: string;
  is_correct: number;
  feedback: string;
  created_at: string;
}

interface StudyQuizPanelProps {
  notebookId: string;
  selectedSourceIds: string[];
  noteCount?: number;
  activeNote?: { id: string; title: string; hasContent: boolean } | null;
  activeGemmaModel: string;
  questions: StudioQuestion[];
  attempts: StudioAttempt[];
  sources: Array<{ id: string; title: string }>;
  notes?: Array<{ id: string; title: string }>;
  onOpenCitation: (sourceId: string, evidenceId: string) => void;
  onOpenNote?: (noteId: string) => void;
  onRefresh: () => Promise<void>;
}

const RATING_BUTTONS: Array<{
  rating: Sm2Rating;
  keyHint: string;
  label: string;
  tone: "again" | "hard" | "good" | "easy";
}> = [
  { rating: 1, keyHint: "1", label: "Again", tone: "again" },
  { rating: 2, keyHint: "2", label: "Hard", tone: "hard" },
  { rating: 3, keyHint: "3", label: "Good", tone: "good" },
  { rating: 4, keyHint: "4", label: "Easy", tone: "easy" },
];

export default function StudyQuizPanel({
  notebookId,
  selectedSourceIds,
  noteCount = 0,
  activeNote = null,
  activeGemmaModel,
  questions,
  attempts,
  sources,
  notes = [],
  onOpenCitation,
  onOpenNote,
  onRefresh,
}: StudyQuizPanelProps) {
  const [filter, setFilter] = useState<"due" | "all" | "missed">("due");
  const [topicFocus, setTopicFocus] = useState("");
  const [quizCount, setQuizCount] = useState(4);
  const [generating, setGenerating] = useState(false);
  const [generatingFromNote, setGeneratingFromNote] = useState(false);
  const [error, setError] = useState("");
  const [statusMsg, setStatusMsg] = useState("");

  // Manual flashcard / question form
  const [showAddForm, setShowAddForm] = useState(false);
  const [newPrompt, setNewPrompt] = useState("");
  const [newAnswer, setNewAnswer] = useState("");
  const [newDistractors, setNewDistractors] = useState("");
  const [addingManual, setAddingManual] = useState(false);

  // Per-question interactive state
  const [revealedFlashcards, setRevealedFlashcards] = useState<Record<string, boolean>>({});
  const [dueCardRevealed, setDueCardRevealed] = useState(false);
  const [submittingId, setSubmittingId] = useState<string | null>(null);

  const notebookQuestions = useMemo(
    () => questions.filter((q) => q.space_id === notebookId),
    [questions, notebookId]
  );

  const srsByQuestion = useMemo(() => {
    const map = new Map<string, ReturnType<typeof parseQuestionSrs>>();
    for (const q of notebookQuestions) {
      map.set(q.id, parseQuestionSrs(q.option_explanations_json, q.in_missed_queue));
    }
    return map;
  }, [notebookQuestions]);

  const stats = useMemo(() => summarizeReviewStats(notebookQuestions), [notebookQuestions]);

  const dueQuestions = useMemo(() => {
    const now = new Date();
    return notebookQuestions
      .filter((q) => {
        const srs = srsByQuestion.get(q.id);
        return srs ? isCardDue(srs, now) : true;
      })
      .sort((a, b) => {
        // Missed cards first, then overdue cards, then brand new cards
        if (a.in_missed_queue !== b.in_missed_queue) {
          return b.in_missed_queue - a.in_missed_queue;
        }
        const sa = srsByQuestion.get(a.id);
        const sb = srsByQuestion.get(b.id);
        const da = sa?.nextDueAt || "";
        const db = sb?.nextDueAt || "";
        return da.localeCompare(db);
      });
  }, [notebookQuestions, srsByQuestion]);

  const currentDueCard = dueQuestions[0] || null;

  // Reset due-card reveal when active card changes
  useEffect(() => {
    setDueCardRevealed(false);
  }, [currentDueCard?.id]);

  // Keyboard shortcuts during focused SM-2 Due Review mode (Space = flip, 1-4 = rate)
  useEffect(() => {
    if (filter !== "due" || !currentDueCard || showAddForm) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.code === "Space" && !dueCardRevealed) {
        e.preventDefault();
        setDueCardRevealed(true);
        return;
      }
      if (dueCardRevealed && ["1", "2", "3", "4"].includes(e.key)) {
        e.preventDefault();
        void rateSrsCard(currentDueCard.id, Number(e.key) as Sm2Rating);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [filter, currentDueCard, dueCardRevealed, showAddForm]); // eslint-disable-line react-hooks/exhaustive-deps

  const visibleQuestions = useMemo(
    () =>
      filter === "missed"
        ? notebookQuestions.filter((q) => q.in_missed_queue === 1)
        : notebookQuestions,
    [notebookQuestions, filter]
  );

  const latestAttemptByQuestion = useMemo(() => {
    const map = new Map<string, StudioAttempt>();
    for (const att of attempts) {
      if (!map.has(att.question_id)) {
        map.set(att.question_id, att);
      }
    }
    return map;
  }, [attempts]);

  const answeredCount = notebookQuestions.filter((q) => latestAttemptByQuestion.has(q.id)).length;
  const correctCount = notebookQuestions.filter(
    (q) => latestAttemptByQuestion.get(q.id)?.is_correct === 1
  ).length;
  const missedCount = notebookQuestions.filter((q) => q.in_missed_queue === 1).length;

  async function handleGenerateQuiz(e: React.FormEvent) {
    e.preventDefault();
    if (selectedSourceIds.length === 0 && noteCount === 0) {
      setError("Check at least one source or write a note in this notebook so Qwen can build questions.");
      return;
    }
    setGenerating(true);
    setError("");
    setStatusMsg("");
    try {
      const res = await fetch("/api/workspace", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "generate_quiz",
          notebookId,
          selectedSourceIds,
          topicFocus: topicFocus.trim() || undefined,
          count: quizCount,
          modelId: activeGemmaModel,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || "Could not generate quiz.");
      setStatusMsg(`Generated ${data.addedCount} questions with ${data.modelId}.`);
      setTopicFocus("");
      await onRefresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setGenerating(false);
    }
  }

  async function handleGenerateCardsFromNote() {
    if (!activeNote?.id || !activeNote.hasContent) return;
    setGeneratingFromNote(true);
    setError("");
    setStatusMsg("");
    try {
      const res = await fetch("/api/workspace", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "generate_cards_from_note",
          noteId: activeNote.id,
          count: quizCount,
          cardFormat: "flashcard",
          modelId: activeGemmaModel,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || "Could not create flashcards from note.");
      setStatusMsg(
        `Added ${data.addedCount} spaced-repetition flashcards from "${data.noteTitle}" to your Due queue.`
      );
      setFilter("due");
      await onRefresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setGeneratingFromNote(false);
    }
  }

  async function handleAddManual(e: React.FormEvent) {
    e.preventDefault();
    if (!newPrompt.trim() || !newAnswer.trim()) return;
    setAddingManual(true);
    setError("");
    try {
      const extraOptions = newDistractors
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean);
      const options = extraOptions.length > 0 ? [newAnswer.trim(), ...extraOptions] : [];
      const res = await fetch("/api/workspace", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create_quiz_question",
          notebookId,
          prompt: newPrompt.trim(),
          correctAnswer: newAnswer.trim(),
          options,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || "Could not save card.");
      setNewPrompt("");
      setNewAnswer("");
      setNewDistractors("");
      setShowAddForm(false);
      await onRefresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setAddingManual(false);
    }
  }

  async function submitAnswer(questionId: string, answer: string, selfAssessedCorrect?: boolean) {
    setSubmittingId(questionId);
    try {
      const res = await fetch("/api/workspace", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "submit_quiz_answer",
          questionId,
          submittedAnswer: answer,
          selfAssessedCorrect,
        }),
      });
      if (res.ok) {
        await onRefresh();
      }
    } finally {
      setSubmittingId(null);
    }
  }

  async function rateSrsCard(questionId: string, rating: Sm2Rating) {
    setSubmittingId(questionId);
    try {
      const res = await fetch("/api/workspace", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "rate_srs_card",
          questionId,
          rating,
        }),
      });
      if (res.ok) {
        setDueCardRevealed(false);
        await onRefresh();
      }
    } finally {
      setSubmittingId(null);
    }
  }

  async function deleteQuestion(questionId: string) {
    await fetch("/api/workspace", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "delete_quiz_question", questionId }),
    });
    await onRefresh();
  }

  function renderSourceCitation(q: StudioQuestion) {
    if (!q.supporting_source_id) return null;
    if (q.supporting_source_id.startsWith("note:")) {
      const noteId = q.supporting_source_id.slice(5);
      const noteMatch = notes.find((n) => n.id === noteId);
      return (
        <CitationChip
          label={`Note: ${noteMatch?.title || "Personal Note"}`}
          onClick={() => onOpenNote?.(noteId)}
        />
      );
    }
    const linkedSrc = sources.find((s) => s.id === q.supporting_source_id);
    if (!linkedSrc || !q.supporting_evidence_id) return null;
    return (
      <CitationChip
        label={linkedSrc.title}
        onClick={() => onOpenCitation(linkedSrc.id, q.supporting_evidence_id!)}
      />
    );
  }

  return (
    <div className="study-quiz-surface">
      {/* Generate with Local Qwen Bar */}
      <form className="quiz-generator-bar" onSubmit={(e) => void handleGenerateQuiz(e)}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flex: 1, minWidth: 180 }}>
          <Sparkles size={15} style={{ color: "var(--accent)", flexShrink: 0 }} />
          <input
            placeholder="Focus topic (optional)…"
            value={topicFocus}
            onChange={(e) => setTopicFocus(e.target.value)}
            disabled={generating || generatingFromNote}
            style={{ flex: 1 }}
          />
        </div>
        <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
          <select
            aria-label="Number of questions"
            className="select-sm"
            value={quizCount}
            onChange={(e) => setQuizCount(Number(e.target.value))}
            disabled={generating || generatingFromNote}
          >
            <option value={3}>3 Qs</option>
            <option value={4}>4 Qs</option>
            <option value={6}>6 Qs</option>
          </select>
          <button
            type="submit"
            className="btn-primary btn-sm"
            disabled={generating || generatingFromNote}
          >
            <Sparkles size={13} /> {generating ? "Generating…" : "Generate"}
          </button>
          {activeNote?.hasContent && (
            <button
              type="button"
              className="btn-ghost btn-sm"
              disabled={generating || generatingFromNote}
              onClick={() => void handleGenerateCardsFromNote()}
              title={`Turn "${activeNote.title}" into SM-2 spaced-repetition flashcards`}
            >
              <FileText size={13} />{" "}
              {generatingFromNote ? "Extracting…" : "Cards from Note"}
            </button>
          )}
          <button
            type="button"
            className="btn-ghost btn-sm"
            onClick={() => setShowAddForm(!showAddForm)}
          >
            <Plus size={14} /> Card
          </button>
        </div>
      </form>

      {error && (
        <div className="studio-alert studio-alert-error" role="alert">
          {error}
        </div>
      )}
      {statusMsg && (
        <div className="studio-alert studio-alert-ok" role="status">
          {statusMsg}
        </div>
      )}

      {showAddForm && (
        <form className="card quiz-manual-form" onSubmit={(e) => void handleAddManual(e)}>
          <h3 style={{ marginTop: 0 }}>Add a flashcard or question</h3>
          <input
            placeholder="Question or front of flashcard (supports LaTeX $...$)…"
            value={newPrompt}
            onChange={(e) => setNewPrompt(e.target.value)}
            disabled={addingManual}
          />
          <input
            placeholder="Correct answer…"
            value={newAnswer}
            onChange={(e) => setNewAnswer(e.target.value)}
            disabled={addingManual}
          />
          <textarea
            rows={2}
            placeholder="Optional wrong choices (one per line for multiple-choice; leave blank for flashcard)…"
            value={newDistractors}
            onChange={(e) => setNewDistractors(e.target.value)}
            disabled={addingManual}
          />
          <div style={{ display: "flex", gap: 8 }}>
            <button
              type="submit"
              className="btn-primary"
              disabled={addingManual || !newPrompt.trim() || !newAnswer.trim()}
            >
              Save Card
            </button>
            <button type="button" className="btn-ghost" onClick={() => setShowAddForm(false)}>
              Cancel
            </button>
          </div>
        </form>
      )}

      {/* Spaced Repetition Mastery & Filter Bar */}
      {notebookQuestions.length > 0 && (
        <div className="srs-stats-strip">
          <div className="studio-tab-pills">
            <button
              type="button"
              className={filter === "due" ? "is-active" : ""}
              onClick={() => setFilter("due")}
            >
              <Clock size={13} /> Due Today ({dueQuestions.length})
            </button>
            <button
              type="button"
              className={filter === "all" ? "is-active" : ""}
              onClick={() => setFilter("all")}
            >
              All ({notebookQuestions.length})
            </button>
            <button
              type="button"
              className={filter === "missed" ? "is-active" : ""}
              onClick={() => setFilter("missed")}
            >
              Missed ({missedCount})
            </button>
          </div>
          <div className="srs-metrics-pills">
            <span title="Cards with interval >= 14 days">
              <Flame size={13} style={{ color: "var(--accent)" }} /> Mastered:{" "}
              <strong>{stats.masteredCount}</strong>
            </span>
            <span title="Latest quiz accuracy">
              Score: <strong>{correctCount}</strong>/{answeredCount}
            </span>
            <span title="Average SM-2 ease factor">
              Ease: <strong>{stats.avgEase.toFixed(1)}×</strong>
            </span>
          </div>
        </div>
      )}

      {/* FOCUSED SM-2 SPACED REPETITION DUE QUEUE */}
      {filter === "due" && notebookQuestions.length > 0 && (
        <div className="srs-session-wrap">
          {!currentDueCard ? (
            <div className="studio-empty-state srs-caught-up">
              <CheckCircle2 size={32} style={{ color: "var(--accent)" }} />
              <h3>All caught up for today!</h3>
              <p>
                Every card in this notebook is scheduled for future spaced review. Generate new
                cards from your books or notes, or switch to <strong>All ({notebookQuestions.length})</strong>{" "}
                for extra practice.
              </p>
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={() => setFilter("all")}
              >
                Browse All Cards
              </button>
            </div>
          ) : (
            (() => {
              const q = currentDueCard;
              const srs = srsByQuestion.get(q.id) || parseQuestionSrs(q.option_explanations_json, q.in_missed_queue);
              let explanation = "";
              try {
                const expObj = JSON.parse(q.option_explanations_json || "{}") as Record<string, string>;
                explanation = expObj.explanation || (q.correct_answer ? expObj[q.correct_answer] || "" : "");
              } catch {
                explanation = "";
              }

              const spokenText = dueCardRevealed
                ? `${q.prompt}\n\nAnswer: ${q.correct_answer || ""}. ${explanation || ""}`
                : q.prompt;

              return (
                <article className="srs-focus-card">
                  <div className="quiz-card-top">
                    <span className="badge">
                      <Brain size={12} /> {dueQuestions.length} due
                    </span>
                    <span className="srs-pill-meta">
                      {srs.repetitionCount === 0
                        ? "New card"
                        : `Interval ${formatIntervalLabel(srs.intervalDays)} · ${srs.repetitionCount} rep${srs.repetitionCount === 1 ? "" : "s"}`}
                    </span>
                    {renderSourceCitation(q)}
                    <ReadAloudBar
                      text={spokenText}
                      label="Listen"
                      resetKey={`due:${q.id}:${dueCardRevealed}`}
                    />
                    <button
                      type="button"
                      className="btn-ghost btn-sm"
                      style={{ marginLeft: "auto", color: "var(--muted)" }}
                      aria-label="Delete card"
                      onClick={() => void deleteQuestion(q.id)}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>

                  <div className="srs-focus-prompt">
                    <MarkdownContent content={q.prompt} inline />
                  </div>

                  {!dueCardRevealed ? (
                    <div className="srs-reveal-area">
                      <button
                        type="button"
                        className="btn-primary"
                        onClick={() => setDueCardRevealed(true)}
                      >
                        <Eye size={15} /> Show Answer <kbd>Space</kbd>
                      </button>
                    </div>
                  ) : (
                    <div className="srs-answer-panel">
                      <div className="srs-answer-body">
                        <div className="srs-answer-label">Answer</div>
                        <div className="srs-answer-value">
                          <MarkdownContent content={q.correct_answer || ""} inline />
                        </div>
                        {explanation && (
                          <div className="srs-answer-explanation">
                            <MarkdownContent content={explanation} inline />
                          </div>
                        )}
                      </div>

                      <div className="srs-rating-prompt">How well did you recall this?</div>
                      <div className="srs-rating-grid">
                        {RATING_BUTTONS.map((btn) => {
                          const preview = computeNextSm2(srs, btn.rating);
                          return (
                            <button
                              key={btn.rating}
                              type="button"
                              className={`srs-rate-btn is-${btn.tone}`}
                              disabled={submittingId === q.id}
                              onClick={() => void rateSrsCard(q.id, btn.rating)}
                            >
                              <span className="srs-rate-label">
                                {btn.label} <kbd>{btn.keyHint}</kbd>
                              </span>
                              <span className="srs-rate-interval">
                                {formatIntervalLabel(preview.intervalDays)}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </article>
              );
            })()
          )}
        </div>
      )}

      {/* ALL / MISSED QUESTION CARDS */}
      {(filter !== "due" || notebookQuestions.length === 0) && (
        <div className="quiz-cards-list">
          {visibleQuestions.length === 0 && (
            <div className="studio-empty-state">
              <BookOpen size={28} />
              <h3>
                {filter === "missed"
                  ? "No missed questions right now"
                  : "Practice active recall with Spaced Repetition"}
              </h3>
              <p>
                {filter === "missed"
                  ? "Questions you miss will collect here and resurface automatically in your Due Today queue."
                  : "Click Generate above (or Cards from Note) to let Qwen build study cards from your books & live notes."}
              </p>
            </div>
          )}

          {visibleQuestions.map((q, index) => {
            let options: string[] = [];
            try {
              const parsed = JSON.parse(q.options_json || "[]");
              if (Array.isArray(parsed)) options = parsed.map(String);
            } catch {
              options = [];
            }

            let explanation = "";
            try {
              const expObj = JSON.parse(q.option_explanations_json || "{}") as Record<string, string>;
              explanation = expObj.explanation || (q.correct_answer ? expObj[q.correct_answer] || "" : "");
            } catch {
              explanation = "";
            }

            const srs = srsByQuestion.get(q.id) || parseQuestionSrs(q.option_explanations_json, q.in_missed_queue);
            const cardDue = isCardDue(srs);
            const lastAttempt = latestAttemptByQuestion.get(q.id);
            const isFlashcard = options.length < 2;
            const isRevealed = Boolean(revealedFlashcards[q.id]);

            const spokenQuizText = isFlashcard
              ? isRevealed
                ? `${q.prompt}\n\nAnswer: ${q.correct_answer || ""}. ${explanation || ""}`
                : q.prompt
              : lastAttempt
              ? `${q.prompt}\n\n${
                  lastAttempt.is_correct ? "Correct!" : `Correct answer: ${q.correct_answer || ""}.`
                } ${explanation || lastAttempt.feedback}`
              : `${q.prompt}\n\n${options
                  .map((opt, idx) => `Option ${String.fromCharCode(65 + idx)}: ${opt}.`)
                  .join("\n")}`;

            return (
              <article key={q.id} className="quiz-card">
                <div className="quiz-card-top">
                  <span className="badge">Q{index + 1}</span>
                  <span className={`srs-pill-meta ${cardDue ? "is-due" : ""}`}>
                    {cardDue
                      ? "Due now"
                      : `Next in ${formatIntervalLabel(srs.intervalDays)}`}
                  </span>
                  {renderSourceCitation(q)}
                  <ReadAloudBar
                    text={spokenQuizText}
                    label="Listen"
                    resetKey={`${q.id}:${Boolean(lastAttempt)}:${isRevealed}`}
                  />
                  <button
                    type="button"
                    className="btn-ghost btn-sm"
                    style={{ marginLeft: "auto", color: "var(--muted)" }}
                    aria-label="Delete question"
                    onClick={() => void deleteQuestion(q.id)}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>

                <div className="quiz-prompt">
                  <MarkdownContent content={q.prompt} inline />
                </div>

                {!isFlashcard ? (
                  <div className="quiz-options">
                    {options.map((opt) => {
                      const chosen = lastAttempt?.submitted_answer === opt;
                      const isRightOption = lastAttempt && q.correct_answer === opt;
                      let cls = "quiz-option-btn";
                      if (lastAttempt) {
                        if (isRightOption) cls += " is-correct";
                        else if (chosen && !lastAttempt.is_correct) cls += " is-wrong";
                      }

                      return (
                        <button
                          key={opt}
                          type="button"
                          className={cls}
                          disabled={submittingId === q.id}
                          onClick={() => void submitAnswer(q.id, opt)}
                        >
                          <MarkdownContent content={opt} inline />
                          {lastAttempt && isRightOption && <CheckCircle2 size={15} />}
                          {lastAttempt && chosen && !lastAttempt.is_correct && <XCircle size={15} />}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="quiz-flashcard-box">
                    {!isRevealed ? (
                      <button
                        type="button"
                        className="btn-ghost"
                        onClick={() => setRevealedFlashcards((r) => ({ ...r, [q.id]: true }))}
                      >
                        <Eye size={14} /> Reveal Answer
                      </button>
                    ) : (
                      <div className="quiz-flashcard-revealed">
                        <div style={{ marginBottom: 8 }}>
                          <strong>Answer:</strong>{" "}
                          <MarkdownContent content={q.correct_answer || ""} inline />
                        </div>
                        <div className="srs-rating-grid is-compact">
                          {RATING_BUTTONS.map((btn) => {
                            const preview = computeNextSm2(srs, btn.rating);
                            return (
                              <button
                                key={btn.rating}
                                type="button"
                                className={`srs-rate-btn is-${btn.tone}`}
                                disabled={submittingId === q.id}
                                onClick={() => void rateSrsCard(q.id, btn.rating)}
                              >
                                <span className="srs-rate-label">{btn.label}</span>
                                <span className="srs-rate-interval">
                                  {formatIntervalLabel(preview.intervalDays)}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {lastAttempt && (
                  <div
                    className={`quiz-feedback ${
                      lastAttempt.is_correct ? "is-correct" : "is-wrong"
                    }`}
                  >
                    <strong>{lastAttempt.is_correct ? "Correct!" : "Review:"}</strong>{" "}
                    <MarkdownContent content={explanation || lastAttempt.feedback} inline />
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
