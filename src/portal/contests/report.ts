export type ReportQuestion = {
  index?: number;
  questionIndex?: number;
  kind: "mcq" | "coding";
  prompt: string;
  points?: number;
  earnedPoints?: number;
  score?: number;
  possiblePoints?: number;
  maxPoints?: number;
  choices?: string[];
  studentChoice?: number | null;
  selectedChoice?: number | null;
  choice?: number | null;
  correctChoice?: number | null;
  correct?: boolean;
  isCorrect?: boolean;
  verdict?: string;
  status?: string;
  explanation?: string;
  language?: string;
  submittedCode?: string;
  source?: string;
  code?: string;
  officialSubmissionId?: string;
  submittedAt?: string;
};

export type StudentReport = {
  assessmentId: string;
  title?: string;
  version: number;
  status: "published" | "withheld" | "provisional" | string;
  publishedAt?: string;
  reviewStatus?: string;
  reviewNote?: string;
  rank?: number | null;
  totalRanked?: number;
  points?: number | null;
  possiblePoints: number;
  mcqPoints?: number;
  mcqPossiblePoints?: number;
  codingPoints?: number;
  codingPossiblePoints?: number;
  elapsedMs?: number | null;
  releaseExplanations?: boolean;
  breakdown?: ReportQuestion[];
  questions?: ReportQuestion[];
};

export function questionPoints(q: ReportQuestion): { earned: number; possible: number } {
  if (typeof q.earnedPoints === "number") {
    return { earned: q.earnedPoints, possible: q.possiblePoints ?? q.maxPoints ?? q.points ?? 0 };
  }
  if (typeof q.possiblePoints === "number" || typeof q.maxPoints === "number") {
    return { earned: q.score ?? q.points ?? 0, possible: q.possiblePoints ?? q.maxPoints ?? 0 };
  }
  return { earned: q.score ?? q.points ?? 0, possible: q.points ?? 0 };
}

export function reportQuestions(report: StudentReport): ReportQuestion[] {
  return report.breakdown ?? report.questions ?? [];
}

export function questionBreakdownTotals(report: StudentReport) {
  const questions = reportQuestions(report);
  let mcqEarned = 0;
  let mcqPossible = 0;
  let codingEarned = 0;
  let codingPossible = 0;
  let mcqCount = 0;
  let codingCount = 0;

  for (const q of questions) {
    const { earned, possible } = questionPoints(q);
    if (q.kind === "mcq") {
      mcqCount += 1;
      mcqEarned += earned;
      mcqPossible += possible;
    } else {
      codingCount += 1;
      codingEarned += earned;
      codingPossible += possible;
    }
  }

  return {
    mcqEarned: report.mcqPoints ?? mcqEarned,
    mcqPossible: report.mcqPossiblePoints ?? mcqPossible,
    codingEarned: report.codingPoints ?? codingEarned,
    codingPossible: report.codingPossiblePoints ?? codingPossible,
    mcqCount,
    codingCount,
  };
}
