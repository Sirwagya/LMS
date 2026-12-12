import { useState } from "react";
import { useLMS } from "../../context/useLMS";
import { useSession } from "../../portal/session";
import { contestSummary, lecturesBySubject } from "../../data/lmsData";
import { subjectPath } from "../../utils/learningRoutes";
import { EmptyState, Metric, PageHeader, SectionHeader } from "../ui/Workspace";
import { ContestLineChart } from "./OverviewScreen";

export function PerformanceScreen() {
  const { allSubjects, currentSemester } = useLMS();
  const { progress, submissions } = useSession();
  const [filter, setFilter] = useState("");
  const [index, setIndex] = useState(0);
  const course =
    allSubjects.find((s) => s.code === filter) ??
    allSubjects.find((s) => contestSummary[s.code]?.history?.length) ??
    allSubjects[0];
  const lectures = lecturesBySubject[course?.code] ?? [];
  const assigned = lectures.flatMap((l) => l.assignments);
  const submitted = new Set(submissions.map((s) => s.assignment_id));
  const summary = contestSummary[course?.code];
  const history = summary?.history ?? [];
  const active = Math.min(index, history.length - 1);
  return (
    <section className="screen">
      <PageHeader
        title="Performance"
        eyebrow={"Insights · Semester " + currentSemester}
        description="Review your scores, lecture progress and submissions by course."
        actions={
          <a className="btn btn-secondary" href="#/overview">
            Attendance overview
          </a>
        }
      />
      {course ? (
        <>
          <label className="account-field self-start max-w-full">
            <span>Course</span>
            <select
              className="account-input"
              value={course.code}
              onChange={(e) => {
                setFilter(e.target.value);
                setIndex(0);
              }}
            >
              {allSubjects.map((s) => (
                <option key={s.code} value={s.code}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <dl className="metrics">
            <Metric
              label="Average score"
              value={summary ? summary.percent + "%" : "—"}
              detail={summary?.detail || "No scores yet"}
            />
            <Metric
              label="Lectures completed"
              value={
                progress.filter((id) => lectures.some((l) => l.id === id))
                  .length +
                " / " +
                lectures.length
              }
              detail="Marked complete"
            />
            <Metric
              label="Assignments submitted"
              value={
                assigned.filter((a) => submitted.has(String(a.id))).length +
                " / " +
                assigned.length
              }
              detail="Includes work awaiting feedback"
            />
          </dl>
          <section className="panel panel-padding">
            <SectionHeader
              title={course.name}
              action={
                <a className="text-link" href={"#" + subjectPath(course.code)}>
                  Open course
                </a>
              }
            />
            {history.length ? (
              <div className="subject-expanded-grid">
                <ContestLineChart
                  code={course.code}
                  average={summary.percent}
                  history={history}
                  activeIndex={active}
                  onSelectIndex={setIndex}
                />
                <div className="contest-attempt-list">
                  {history.map((entry, i) => (
                    <button
                      key={i}
                      className={
                        "contest-attempt-row " +
                        (i === active ? "is-active" : "")
                      }
                      aria-pressed={i === active}
                      onClick={() => setIndex(i)}
                    >
                      <div className="contest-attempt-title">{entry.title}</div>
                      <span className="contest-attempt-meta">
                        {entry.date} · {entry.score} · {entry.percent}%
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <EmptyState
                title="No scores yet"
                description="Graded assignments and contest scores will appear here."
              />
            )}
          </section>
        </>
      ) : (
        <EmptyState
          title="No courses"
          description="Choose a semester with enrolled courses."
        />
      )}
    </section>
  );
}
