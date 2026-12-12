import { useAcademics } from "./useAcademics";
import { sessionDestination, studentPath } from "../utils/studentRoutes";
import { resolveLearningRoute } from "../utils/learningRoutes";
import { useCallback, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { useSession } from "../portal/session";
import { LMSContext } from "./state";
import {
  semesterSubjects,
  lecturesBySubject,
  feeRecords,
} from "../data/lmsData";

function readRoute() {
  try {
    const hash = window.location.hash.slice(1);
    return studentPath(
      hash || window.location.pathname + window.location.search,
    );
  } catch {
    return "/not-found";
  }
}

function semesterForRoute(route: string) {
  let code = route.split("/")[2];
  if (route.startsWith("/coding/"))
    code =
      Object.keys(lecturesBySubject).find((c) =>
        lecturesBySubject[c]?.some((l) =>
          l.assignments.some((a) => String(a.id) === code),
        ),
      ) || "";
  else if (!route.startsWith("/subjects/")) return undefined;
  return Object.keys(semesterSubjects)
    .map(Number)
    .find((sem) => semesterSubjects[sem]?.some((s) => s.code === code));
}

export function LMSProvider({ children }: { children: ReactNode }) {
  useSession();
  const [requested, setRoute] = useState(readRoute);
  const academics = useAcademics();
  const [chosenProgram, chooseProgram] = useState<number>();
  const legacy =
    requested === "/sessions" ||
    requested.startsWith("/sessions?") ||
    requested.startsWith("/sessions/");
  const destination = legacy
    ? sessionDestination(
        requested,
        academics.offerings,
        academics.sessions,
        lecturesBySubject,
      )
    : undefined;
  const route = legacy
    ? destination
      ? decodeURIComponent(destination)
      : academics.loading
        ? "/opening-session"
        : "/unknown-session"
    : requested;
  const [chosenSemester, setCurrentSemester] = useState(
    () => semesterForRoute(readRoute()) || 3,
  );
  const [theme, setTheme] = useState<"light" | "dark">(() => {
    try {
      const saved = localStorage.getItem("vedam-theme");
      return saved === "light" || saved === "dark"
        ? saved
        : window.matchMedia("(prefers-color-scheme: dark)").matches
          ? "dark"
          : "light";
    } catch {
      return "light";
    }
  });
  const [overviewTab, setOverviewTab] = useState<"attendance" | "contests">(
    "attendance",
  );
  const [weekOffset, setWeekOffset] = useState(0);
  const [invoiceId, selectInvoice] = useState<string | null>(null);
  const [isNoticesDrawerOpen, setIsNoticesDrawerOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const learning = resolveLearningRoute(route, lecturesBySubject);
  const currentSubjectCode = route.startsWith("/subjects/")
    ? route.split("/")[2] || ""
    : "";
  const selectedLectureId =
    route.split("/")[3] === "lectures"
      ? Number(route.split("/")[4])
      : (lecturesBySubject[currentSubjectCode]?.[0]?.id ?? null);
  const routeSemester = semesterForRoute(route);
  const programId =
    academics.semesters.find((s) => s.id === routeSemester)?.programId ??
    chosenProgram ??
    academics.programs[0]?.programId;
  const available = academics.semesters.filter(
    (s) => s.programId === programId,
  );
  const semesters = available.length
    ? available
    : Object.keys(semesterSubjects)
        .map(Number)
        .map((id) => ({ id, title: "Semester " + id }));
  const currentSemester =
    routeSemester ??
    (semesters.some((s) => s.id === chosenSemester)
      ? chosenSemester
      : (semesters.at(-1)?.id ?? 3));
  const allSubjects = semesterSubjects[currentSemester] || [];
  function setProgram(id: number) {
    chooseProgram(id);
    const semester = academics.semesters
      .filter((s) => s.programId === id)
      .at(-1);
    if (semester) setCurrentSemester(semester.id);
    window.location.hash = "/dashboard";
  }
  useEffect(() => {
    if (!destination || destination.startsWith("/class/")) return;
    window.location.replace("#" + destination);
  }, [destination]);
  const subjectByCode = useCallback(
    (code: string) =>
      Object.values(semesterSubjects)
        .flat()
        .find((s) => s.code === code),
    [],
  );
  const toggleTheme = useCallback(
    () => setTheme((prev) => (prev === "dark" ? "light" : "dark")),
    [],
  );
  const showToast = useCallback(
    (message: string) => setToastMessage(message),
    [],
  );
  const changeWeek = useCallback(
    (delta: number) =>
      setWeekOffset((prev) => Math.max(-2, Math.min(8, prev + delta))),
    [],
  );
  const resetWeek = useCallback(() => setWeekOffset(0), []);
  const setSemester = useCallback(
    (semester: number) => {
      if (!semesters.some((s) => s.id === semester)) return;
      setCurrentSemester(semester);
      if (
        route.startsWith("/subjects/") &&
        !semesterSubjects[semester]?.some((s) => s.code === currentSubjectCode)
      ) {
        window.location.hash = "/dashboard";
      }
    },
    [route, currentSubjectCode, semesters],
  );

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    try {
      localStorage.setItem("vedam-theme", theme);
    } catch {
      /* Storage may be blocked. */
    }
  }, [theme]);

  useEffect(() => {
    if (learning && route.startsWith("/coding/"))
      window.location.replace(`#${learning.canonical}`);
  }, [route, learning]);

  useEffect(() => {
    const handleHashChange = () => {
      const next = readRoute();
      selectInvoice(null);
      setRoute(next);
      const semester = semesterForRoute(next);
      if (semester) {
        setCurrentSemester(semester);
        const program = academics.semesters.find((s) => s.id === semester);
        if (program) chooseProgram(program.programId);
      }
      const sameCourse =
        next.startsWith("/subjects/") &&
        route.startsWith("/subjects/") &&
        next.split("/")[2] === route.split("/")[2];
      if (!sameCourse) {
        window.scrollTo({ top: 0, behavior: "instant" });
        document.getElementById("main-content")?.focus({ preventScroll: true });
      }
    };
    window.addEventListener("hashchange", handleHashChange);
    return () => window.removeEventListener("hashchange", handleHashChange);
  }, [route, academics.semesters]);

  useEffect(() => {
    if (!toastMessage) return;
    const timer = window.setTimeout(() => setToastMessage(null), 5000);
    return () => window.clearTimeout(timer);
  }, [toastMessage]);

  useEffect(() => {
    const page = learning?.assignment
      ? learning.assignment.title
      : learning?.lecture
        ? learning.lecture.title
        : route.startsWith("/coding/")
          ? "Coding challenge"
          : route.startsWith("/subjects/")
            ? subjectByCode(currentSubjectCode)?.name || "Course not found"
            : route.startsWith("/class/")
              ? "Class session"
              : route.startsWith("/contests/")
                ? "Contest"
                : {
                    "/dashboard": "Dashboard",
                    "/transactions": "Transactions",
                    "/performance": "Performance",
                    "/resume": "Resume builder",
                    "/overview": "Attendance & results",
                    "/assignments": "Assignments & progress",
                    "/schedule": "Timetable",
                    "/fees": "Fees & receipts",
                    "/account": "Account",
                  }[route] || "Page not found";
    document.title = `${page} · Vedam`;
  }, [route, currentSubjectCode, subjectByCode, learning]);

  const copyText = useCallback(
    async (value: string) => {
      try {
        await navigator.clipboard.writeText(value);
        showToast("Enrollment ID copied to clipboard.");
      } catch {
        showToast(
          "Could not copy. Select the enrollment ID and copy it manually.",
        );
      }
    },
    [showToast],
  );

  return (
    <LMSContext.Provider
      value={{
        academics,
        programId,
        setProgram,
        semesters,
        currentSemester,
        setSemester,
        theme,
        toggleTheme,
        route,
        currentSubjectCode,
        selectedLectureId,
        overviewTab,
        setOverviewTab,
        weekOffset,
        changeWeek,
        resetWeek,
        invoiceId,
        selectInvoice,
        isNoticesDrawerOpen,
        setIsNoticesDrawerOpen,
        toastMessage,
        showToast,
        copyText,
        allSubjects,
        subjectByCode,
        fees: feeRecords,
        hasOverdueFees: feeRecords.some((f) => f.status === "Overdue"),
      }}
    >
      {children}
    </LMSContext.Provider>
  );
}
