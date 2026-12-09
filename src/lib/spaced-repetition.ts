/**
 * Pure TypeScript SM-2 Spaced Repetition engine.
 * Zero Node dependencies so both client review UI (button interval previews)
 * and server persistence share identical scheduling math.
 */

export type Sm2Rating = 1 | 2 | 3 | 4; // 1=Again, 2=Hard, 3=Good, 4=Easy

export interface CardSrsState {
  intervalDays: number;
  repetitionCount: number;
  easeFactor: number;
  nextDueAt: string | null;
  lastReviewedAt: string | null;
  lapses: number;
}

export const DEFAULT_CARD_SRS: CardSrsState = Object.freeze({
  intervalDays: 0,
  repetitionCount: 0,
  easeFactor: 2.5,
  nextDueAt: null,
  lastReviewedAt: null,
  lapses: 0,
});

/**
 * Extracts per-card SM-2 state embedded inside `questions.option_explanations_json`
 * without requiring a schema migration or breaking existing explanation fields.
 */
export function parseQuestionSrs(
  optionExplanationsJson: string | null | undefined,
  inMissedQueue = 0
): CardSrsState {
  try {
    const parsed = JSON.parse(optionExplanationsJson || "{}") as {
      srs?: Partial<CardSrsState>;
    };
    const s = parsed?.srs;
    if (s && typeof s === "object") {
      return {
        intervalDays:
          typeof s.intervalDays === "number" && Number.isFinite(s.intervalDays)
            ? Math.max(0, Math.round(s.intervalDays))
            : 0,
        repetitionCount:
          typeof s.repetitionCount === "number" && Number.isFinite(s.repetitionCount)
            ? Math.max(0, Math.round(s.repetitionCount))
            : 0,
        easeFactor:
          typeof s.easeFactor === "number" && Number.isFinite(s.easeFactor)
            ? Math.max(1.3, Number(s.easeFactor.toFixed(2)))
            : 2.5,
        nextDueAt: typeof s.nextDueAt === "string" ? s.nextDueAt : null,
        lastReviewedAt: typeof s.lastReviewedAt === "string" ? s.lastReviewedAt : null,
        lapses:
          typeof s.lapses === "number" && Number.isFinite(s.lapses)
            ? Math.max(0, Math.round(s.lapses))
            : 0,
      };
    }
  } catch {
    // ignore malformed JSON
  }

  return {
    ...DEFAULT_CARD_SRS,
    lapses: inMissedQueue === 1 ? 1 : 0,
  };
}

export function mergeQuestionSrsIntoJson(
  optionExplanationsJson: string | null | undefined,
  nextSrs: CardSrsState
): string {
  let obj: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(optionExplanationsJson || "{}");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      obj = parsed as Record<string, unknown>;
    }
  } catch {
    obj = {};
  }
  obj.srs = nextSrs;
  return JSON.stringify(obj);
}

/**
 * Computes the next SM-2 schedule given the current card state and learner rating.
 * Rating mapping:
 *  - 1 (Again): Lapse — reset repetitions to 0, review again immediately (0d), ease -0.20
 *  - 2 (Hard):  Keep learning or mild 1.2x interval growth, ease -0.15
 *  - 3 (Good):  Classic SM-2 progression (1d -> 6d -> round(interval * ease))
 *  - 4 (Easy):  Accelerated progression (4d -> round(interval * ease * 1.3)), ease +0.15
 */
export function computeNextSm2(
  current: CardSrsState,
  rating: Sm2Rating,
  nowDate: Date = new Date()
): CardSrsState {
  const nowIso = nowDate.toISOString();
  let ease = Math.max(1.3, Number(current.easeFactor || 2.5));
  let reps = Math.max(0, Math.round(current.repetitionCount || 0));
  let interval = Math.max(0, Math.round(current.intervalDays || 0));
  let lapses = Math.max(0, Math.round(current.lapses || 0));

  if (rating === 1) {
    // Again
    reps = 0;
    interval = 0;
    lapses += 1;
    ease = Math.max(1.3, Number((ease - 0.2).toFixed(2)));
    // Due again in 10 minutes so it stays in today's due queue
    const due = new Date(nowDate.getTime() + 10 * 60 * 1000).toISOString();
    return {
      intervalDays: 0,
      repetitionCount: 0,
      easeFactor: ease,
      nextDueAt: due,
      lastReviewedAt: nowIso,
      lapses,
    };
  }

  if (rating === 2) {
    // Hard
    ease = Math.max(1.3, Number((ease - 0.15).toFixed(2)));
    if (reps === 0) {
      interval = 1;
      reps = 1;
    } else {
      interval = Math.max(1, Math.round(interval * 1.2));
      reps += 1;
    }
  } else if (rating === 3) {
    // Good
    if (reps === 0) {
      interval = 1;
    } else if (reps === 1) {
      interval = 6;
    } else {
      interval = Math.max(interval + 1, Math.round(interval * ease));
    }
    reps += 1;
  } else {
    // Easy (4)
    ease = Math.min(3.2, Number((ease + 0.15).toFixed(2)));
    if (reps === 0) {
      interval = 4;
    } else if (reps === 1) {
      interval = 8;
    } else {
      interval = Math.max(interval + 2, Math.round(interval * ease * 1.3));
    }
    reps += 1;
  }

  const nextDue = new Date(nowDate.getTime() + interval * 24 * 60 * 60 * 1000).toISOString();

  return {
    intervalDays: interval,
    repetitionCount: reps,
    easeFactor: ease,
    nextDueAt: nextDue,
    lastReviewedAt: nowIso,
    lapses,
  };
}

export function isCardDue(srs: CardSrsState, nowDate: Date = new Date()): boolean {
  if (!srs.nextDueAt) return true; // Never reviewed yet -> ready for first review!
  const dueMs = Date.parse(srs.nextDueAt);
  if (!Number.isFinite(dueMs)) return true;
  return dueMs <= nowDate.getTime();
}

export function formatIntervalLabel(intervalDays: number): string {
  if (intervalDays <= 0) return "10m";
  if (intervalDays === 1) return "1d";
  if (intervalDays < 30) return `${intervalDays}d`;
  const months = Math.round((intervalDays / 30) * 10) / 10;
  return `${months}mo`;
}

export function summarizeReviewStats(
  cards: Array<{ option_explanations_json?: string | null; in_missed_queue?: number }>,
  nowDate: Date = new Date()
): {
  total: number;
  dueCount: number;
  newCount: number;
  masteredCount: number;
  learningCount: number;
  avgEase: number;
} {
  let dueCount = 0;
  let newCount = 0;
  let masteredCount = 0;
  let learningCount = 0;
  let easeSum = 0;

  for (const card of cards) {
    const srs = parseQuestionSrs(card.option_explanations_json, card.in_missed_queue ?? 0);
    easeSum += srs.easeFactor;
    if (!srs.lastReviewedAt) {
      newCount += 1;
      dueCount += 1;
    } else {
      if (isCardDue(srs, nowDate)) dueCount += 1;
      if (srs.intervalDays >= 14 && srs.repetitionCount >= 3) {
        masteredCount += 1;
      } else {
        learningCount += 1;
      }
    }
  }

  return {
    total: cards.length,
    dueCount,
    newCount,
    masteredCount,
    learningCount,
    avgEase: cards.length > 0 ? Number((easeSum / cards.length).toFixed(2)) : 2.5,
  };
}
