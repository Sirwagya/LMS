import {
  assignmentPath,
  lecturePath,
  subjectPath,
  type LectureCatalog,
} from "./learningRoutes.ts";

export type Offering = {
  courseOfferingId: number;
  courseCode: string;
  semesterId: number;
  programId: number;
  label: string;
  batch: string;
  description: string;
  title: string;
};
export type ClassSession = {
  id: number;
  courseOfferingId: number;
  lectureId?: number;
  startTime: number;
  endTime: number;
  title: string;
  topic: string;
  label: string;
  room?: string;
};
const aliases: Record<string, string> = {
  "/": "/dashboard",
  "/index.html": "/dashboard",
  "/home": "/dashboard",
  "/profile": "/account",
  "/profile/resume": "/resume",
  "/insights/overview": "/overview",
  "/insights/performance": "/performance",
  "/fees/transactions": "/transactions",
};
export function studentPath(raw: string) {
  const [path, query] = raw.split("?");
  if (path === "/sessions" || path.startsWith("/sessions/")) return raw;
  if (
    path === "/fees" &&
    new URLSearchParams(query).get("tab") === "transactions"
  )
    return "/transactions";
  return aliases[path] ?? decodeURIComponent(path);
}

// Resolve only within the enrolled course. Query parameters never supply attendance.
export function sessionDestination(
  raw: string,
  offerings: Offering[],
  sessions: ClassSession[],
  catalog: LectureCatalog,
) {
  const [path, query] = raw.split("?");
  const match = /^\/sessions(?:\/(\d+)(?:\/([^/]+))?)?$/.exec(path);
  if (!match) return;
  const id = new URLSearchParams(query).get("courseOfferingId");
  const session = sessions.find((s) => String(s.id) === match[1]);
  const offering = offerings.find(
    (o) =>
      String(o.courseOfferingId) === (id ?? String(session?.courseOfferingId)),
  );
  if (!offering || !Object.hasOwn(catalog, offering.courseCode)) return;
  const code = offering.courseCode;
  if (!match[1]) return subjectPath(code);
  if (!session || session.courseOfferingId !== offering.courseOfferingId)
    return;
  if (session.lectureId == null)
    return match[2] ? undefined : "/class/" + session.id;
  const lecture = catalog[code].find((l) => l.id === session.lectureId);
  if (!lecture) return;
  if (!match[2]) return lecturePath(code, lecture.id);
  const question = lecture.assignments.find(
    (a) => encodeURIComponent(String(a.id)) === match[2],
  );
  if (question) return assignmentPath(code, lecture.id, question.id);
}
