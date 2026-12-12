import { useState } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  Search,
  PlayCircle,
  FileText,
  ClipboardList,
} from "lucide-react";
import { lecturesBySubject } from "../../data/lmsData";
import { useLMS } from "../../context/useLMS";
import { useSession } from "../../portal/session";
import { attendance } from "../../utils/academic";
import { lecturePath } from "../../utils/learningRoutes";
import { PageHeader, Badge, EmptyState } from "../ui/Workspace";
export function SubjectScreen() {
  const { academics, currentSubjectCode, subjectByCode } = useLMS(),
    { progress, submissions } = useSession(),
    [month, setMonth] = useState(""),
    [query, setQuery] = useState("");
  const subject = subjectByCode(currentSubjectCode),
    lectures = lecturesBySubject[currentSubjectCode] || [];
  if (!subject)
    return (
      <EmptyState
        title="Subject not found"
        description="Return to your subjects and choose an available course."
      />
    );
  const offering = academics.offerings.find(
    (o) => o.courseCode === currentSubjectCode,
  );
  const meetings = academics.sessions
    .filter(
      (s) => s.courseOfferingId === offering?.courseOfferingId && !s.lectureId,
    )
    .sort((a, b) => b.startTime - a.startTime);
  const sessionMonth = (time: number) =>
    new Date(time * 1000).toLocaleString("en-GB", {
      month: "long",
      timeZone: "Asia/Kolkata",
    });
  const months = [
    ...new Set(
      [
        ...lectures.map((l) => l.month),
        ...meetings.map((s) => sessionMonth(s.startTime)),
      ].filter(Boolean),
    ),
  ];
  const matches = (label: string, text: string) =>
    (!month || month === label) &&
    text.toLowerCase().includes(query.trim().toLowerCase());
  const filtered = lectures.filter((l) =>
    matches(l.month, [l.code, l.title, l.summary].join(" ")),
  );
  const schedule = meetings.filter((s) =>
    matches(sessionMonth(s.startTime), s.label + " " + s.title),
  );
  const submitted = new Set(submissions.map((s) => s.assignment_id));
  const att = attendance(subject);
  return (
    <section className="screen">
      <a className="text-link self-start" href="#/dashboard">
        <ArrowLeft />
        All subjects
      </a>
      <PageHeader
        eyebrow={`${subject.credits} credits · ${lectures.length} lectures`}
        title={subject.name}
        description={[offering?.description, subject.instructor]
          .filter(Boolean)
          .join(" · ")}
        actions={<Badge>{att.percent.toFixed(1)}% course attendance</Badge>}
      />
      <div className="subject-learning-intro">
        <h2>Your lectures</h2>
        <p className="muted">
          Open a lecture for its video, notes, assignments and attendance.
        </p>
        <select
          aria-label="Filter by month"
          className="semester-select"
          value={month}
          onChange={(e) => setMonth(e.target.value)}
        >
          <option value="">All months</option>
          {months.map((m) => (
            <option key={m}>{m}</option>
          ))}
        </select>
        <div className="search-field">
          <Search aria-hidden="true" />
          <input
            type="search"
            aria-label="Search subject lectures"
            placeholder="Find a lecture…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </div>
      <div className="subject-lecture-grid">
        {filtered.map((lecture, i) => (
          <a
            key={lecture.id}
            className="panel subject-lecture-card"
            href={`#${lecturePath(currentSubjectCode, lecture.id)}`}
          >
            <div className="section-header">
              <span className="eyebrow">
                {lecture.code.replace(/^LEC\s*/i, "Lecture ")} · {lecture.date}
              </span>
              <Badge
                tone={
                  lecture.attendance === "Present"
                    ? "success"
                    : lecture.attendance === "Absent"
                      ? "warning"
                      : "neutral"
                }
              >
                {lecture.attendance === "Awaiting"
                  ? "Attendance pending"
                  : lecture.attendance}
              </Badge>
            </div>
            <h2>{lecture.title}</h2>
            <p className="muted">{lecture.summary}</p>
            <div className="lecture-content-counts">
              <span>
                <PlayCircle size={14} />
                {lecture.recordingUrl ? "Video" : "Video pending"}
              </span>
              <span>
                <FileText size={14} />
                Notes
              </span>
              <span>
                <ClipboardList size={14} />
                {
                  lecture.assignments.filter((a) => submitted.has(String(a.id)))
                    .length
                }
                /{lecture.assignments.length} assignments submitted
              </span>
            </div>
            <div className="subject-lecture-footer">
              <span>
                {progress.includes(lecture.id)
                  ? "Completed · Review"
                  : "Open lecture " + (i + 1)}
              </span>
              <ArrowUpRight size={16} />
            </div>
          </a>
        ))}
      </div>
      {schedule.length > 0 && (
        <section className="panel panel-padding">
          <h2>Class schedule</h2>
          <p className="muted text-sm my-3">
            These sessions have no published lecture materials yet.
          </p>
          {schedule.map((s) => (
            <a
              className="notice-row"
              key={s.id}
              href={`#/sessions/${s.id}?courseOfferingId=${s.courseOfferingId}`}
            >
              <span className="eyebrow">{s.label}</span>
              <span className="flex-1">{s.title}</span>
              <span className="muted text-sm">
                {new Date(s.startTime * 1000).toLocaleDateString("en-GB", {
                  timeZone: "Asia/Kolkata",
                })}
              </span>
              <ArrowUpRight size={16} />
            </a>
          ))}
        </section>
      )}
      {!filtered.length && !schedule.length && (
        <EmptyState
          title={query || month ? "No matching lectures" : "No lectures yet"}
          description={
            query || month
              ? "Try another topic."
              : "Your teacher will publish lectures here."
          }
        />
      )}
    </section>
  );
}
