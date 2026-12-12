import { Activity, useRef } from "react";
import { ArrowLeft, FileText } from "lucide-react";
import {
  subjectPath,
  assignmentPath,
  lectureViewPath,
  lectureViews,
  type LectureView,
} from "../../utils/learningRoutes";
import type { Lecture } from "../../types";
import { useLMS } from "../../context/useLMS";
import { useSession } from "../../portal/session";
import { attendance } from "../../utils/academic";
import { PageHeader, Badge } from "../ui/Workspace";
import {
  AssignmentSubmission,
  LearningTools,
} from "../../portal/LearningTools";

const viewLabels = {
  session: "Session",
  attendance: "Attendance",
  assignments: "Assignments",
};

export function LecturesScreen({
  lecture: selected,
  view,
}: {
  lecture: Lecture;
  view: LectureView;
}) {
  const { currentSubjectCode, subjectByCode, showToast } = useLMS();
  const { submissions } = useSession();
  const recording = useRef<HTMLVideoElement>(null);
  const subject = subjectByCode(currentSubjectCode);
  const att = subject && attendance(subject);

  return (
    <section className="screen">
      <a
        href={`#${subjectPath(currentSubjectCode)}`}
        className="text-link self-start"
      >
        <ArrowLeft aria-hidden="true" />
        Back to {subject?.name ?? "subject"}
      </a>
      <PageHeader
        eyebrow={[selected.code, selected.date, selected.duration]
          .filter(Boolean)
          .join(" · ")}
        title={selected.title}
      />
      <nav className="segmented lecture-views" aria-label="Lecture views">
        {lectureViews.map((name) => (
          <a
            key={name}
            href={`#${lectureViewPath(currentSubjectCode, selected.id, name)}`}
            aria-current={view === name ? "page" : undefined}
          >
            {viewLabels[name]}
            {name === "assignments" && ` (${selected.assignments.length})`}
          </a>
        ))}
      </nav>
      <article
        className="panel lecture-reader lecture-view"
        aria-label={viewLabels[view]}
      >
        {view === "session" && (
          <>
            <section id="lecture-video" className="reader-section">
              <h3>Lecture video</h3>
              {selected.recordingUrl ? (
                <>
                  <video
                    ref={recording}
                    className="lecture-video"
                    controls
                    preload="metadata"
                    src={selected.recordingUrl}
                    aria-label="Lecture recording"
                  />
                  <button
                    className="btn btn-secondary mt-3"
                    onClick={() =>
                      void recording.current
                        ?.play()
                        .catch(() =>
                          showToast("Recording unavailable. Please try again."),
                        )
                    }
                  >
                    Watch recording
                  </button>
                </>
              ) : (
                <p className="inline-note mt-4">
                  No recording has been uploaded for this lecture.
                </p>
              )}
            </section>
            <section id="lecture-notes" className="reader-section">
              <h3>Notes & materials</h3>
              <p className="summary lecture-notes-text">{selected.summary}</p>
              <p className="muted text-xs mb-3">
                Download the published course materials below. Sample notes are
                included for local learning.
              </p>
              {(selected.resources.length
                ? selected.resources
                : [{ title: selected.slides, type: "Slides" }]
              ).map((res, i) => (
                <div key={i} className="file-row">
                  <span className="file-name">
                    <FileText aria-hidden="true" />
                    {res.title.replace(
                      new RegExp(`^${currentSubjectCode}[_\\s-]+`, "i"),
                      "",
                    )}
                  </span>
                  <span className="shrink-0">{res.size || res.type}</span>
                  {res.url && (
                    <a className="text-link" href={res.url} download>
                      Download
                    </a>
                  )}
                </div>
              ))}
            </section>
            <LearningTools key={selected.id} lectureId={selected.id} />
          </>
        )}
        {/* Keep inline submission drafts when moving between this lecture's views. */}
        <Activity mode={view === "assignments" ? "visible" : "hidden"}>
          <section id="lecture-assignments" className="reader-section">
            <h3>Assignments</h3>
            {!selected.assignments.length && (
              <p className="muted mt-3">
                No assignments have been published for this lecture.
              </p>
            )}
            {selected.assignments.map((item, index) => {
              const saved = submissions.find(
                (s) => s.assignment_id === String(item.id),
              );
              const coding = item.kind === "coding";
              const href = `#${assignmentPath(currentSubjectCode, selected.id, item.id)}`;
              const status = saved?.score
                ? coding
                  ? "Accepted"
                  : "Graded"
                : saved
                  ? "Submitted"
                  : "Pending";
              return (
                <div key={item.id}>
                  <div
                    className={
                      coding
                        ? "assignment-row lecture-coding-row"
                        : "assignment-row"
                    }
                  >
                    {coding && (
                      <a className="btn btn-primary" href={href}>
                        {saved?.score
                          ? `View solution · ${saved.score}`
                          : "Solve coding challenge"}
                      </a>
                    )}
                    <div>
                      <p className="eyebrow">
                        {index + 1} ·{" "}
                        {item.problem
                          ? "Coding · " + item.problem.difficulty
                          : "Written"}
                      </p>
                      <h4>
                        <a className="lecture-assignment-link" href={href}>
                          {item.title}
                        </a>
                      </h4>
                      <p>
                        {item.dueDate
                          ? `Due ${item.dueDate}`
                          : "No due date listed"}
                        {item.score ? ` · Score ${item.score}` : ""}
                      </p>
                    </div>
                    <Badge tone={saved ? "success" : "warning"}>{status}</Badge>
                  </div>
                  {!coding && <AssignmentSubmission assignment={item} />}
                </div>
              );
            })}
          </section>
        </Activity>
        {view === "attendance" && (
          <section id="lecture-attendance" className="reader-section">
            <div className="section-header">
              <h3>Attendance</h3>
              <Badge
                tone={selected.attendance === "Present" ? "success" : "neutral"}
              >
                {selected.attendance === "Awaiting"
                  ? "Not recorded"
                  : selected.attendance}
              </Badge>
            </div>
            <p className="muted text-xs">
              {selected.attendance === "Present"
                ? "Your attendance is confirmed for this class."
                : selected.attendance === "Awaiting"
                  ? "Attendance has not been recorded yet."
                  : "Your attendance was recorded as " +
                    selected.attendance.toLowerCase() +
                    "."}{" "}
              Lesson completion and class attendance are tracked separately.
            </p>
            {att && (
              <p className="lecture-attendance-total">
                Course total:{" "}
                <strong>
                  {att.attended}/{att.total} classes · {att.percent.toFixed(1)}%
                </strong>
              </p>
            )}
          </section>
        )}
      </article>
    </section>
  );
}
