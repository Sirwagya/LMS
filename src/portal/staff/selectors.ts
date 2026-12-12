import { lecturesBySubject, semesterSubjects } from "../../data/lmsData.ts";

export const courses = () => Object.values(semesterSubjects).flat();

// Build only when staff open submissions. A bootstrap refresh replaces the catalog.
const titleIndexes = new WeakMap<typeof lecturesBySubject, Map<string, string>>();
export function assignmentTitle(id: string) {
  let titles = titleIndexes.get(lecturesBySubject);
  if (!titles) {
    titles = new Map();
    for (const lectures of Object.values(lecturesBySubject))
      for (const lecture of lectures)
        for (const assignment of lecture.assignments) {
          const key = String(assignment.id);
          if (!titles.has(key)) titles.set(key, assignment.title);
        }
    titleIndexes.set(lecturesBySubject, titles);
  }
  return titles.get(id);
}
