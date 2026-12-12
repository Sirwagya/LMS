import type {
  Subject,
  Notice,
  Lecture,
  WeekSchedule,
  ContestSummaryItem,
  ContestRecord,
  FeeItem,
} from "../types";

// Portal installs a complete snapshot before rendering either workspace.
// ES module live bindings let readers observe replacements without mutating old snapshots.
export let drawerNotices: Notice[] = [];
export let semesterSubjects: Record<number, Subject[]> = {};
export let lecturesBySubject: Record<string, Lecture[]> = {};
export let contestSummary: Record<string, ContestSummaryItem> = {};
export let recentContests: ContestRecord[] = [];
export let demoWeek: WeekSchedule = { start: "", published: false, days: {} };
export let feeRecords: FeeItem[] = [];

export function hydrateAcademic(data: {
  semesterSubjects: typeof semesterSubjects;
  lecturesBySubject: typeof lecturesBySubject;
  contestSummary: typeof contestSummary;
  recentContests: typeof recentContests;
  demoWeek: typeof demoWeek;
  drawerNotices: typeof drawerNotices;
  fees: typeof feeRecords;
}) {
  semesterSubjects = data.semesterSubjects;
  lecturesBySubject = data.lecturesBySubject;
  contestSummary = data.contestSummary;
  recentContests = data.recentContests;
  drawerNotices = data.drawerNotices;
  demoWeek = data.demoWeek;
  feeRecords = data.fees;
}
