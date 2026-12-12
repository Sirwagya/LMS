import { useEffect, useState } from "react";
import { api, transport } from "../portal/api";
import type { ClassSession, Offering } from "../utils/studentRoutes";

type Program = { programId: number; programTitle: string };
type Semester = {
  id: number;
  label: string;
  title: string;
  programId: number;
  startDate: number;
  endDate: number;
};
type AcademicData = {
  programs: Program[];
  semesters: Semester[];
  offerings: Offering[];
  sessions: ClassSession[];
};
const empty: AcademicData = {
  programs: [],
  semesters: [],
  offerings: [],
  sessions: [],
};
async function get<T>(path: string) {
  return (await api<{ data: T }>((transport.isDesktop ? "" : "/v1") + path))
    .data;
}
async function pages<T>(path: string) {
  const rows: T[] = [];
  for (let page = 0; ; page++) {
    const result = await get<{ items: T[]; last: boolean }>(
      path + (path.includes("?") ? "&" : "?") + "size=250&page=" + page,
    );
    rows.push(...result.items);
    if (result.last || !result.items.length) return rows;
  }
}
async function load(): Promise<AcademicData> {
  const programs = await pages<Program>("/program-enrolments");
  if (!programs.length) return empty;
  const [semesters, offerings] = await Promise.all([
    Promise.all(
      programs.map((p) =>
        get<Semester[]>("/semesters?programId=" + p.programId),
      ),
    ),
    pages<Offering>("/course-offering-enrolments"),
  ]);
  const enrolled = new Set(offerings.map((o) => o.courseOfferingId));
  const sessions = await Promise.all(
    [...new Set(offerings.map((o) => o.semesterId))].map((id) =>
      pages<ClassSession>("/class-sessions?semesterId=" + id),
    ),
  );
  return {
    programs,
    semesters: semesters.flat(),
    offerings,
    sessions: sessions.flat().filter((s) => enrolled.has(s.courseOfferingId)),
  };
}

export function useAcademics() {
  const [snapshot, setSnapshot] = useState<AcademicData>();
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    let active = true;
    function reload() {
      load()
        .then((data) => {
          if (active) {
            setSnapshot(data);
            setOffline(false);
          }
        })
        .catch(() => {
          if (active) setOffline(true);
        });
    }
    reload();
    window.addEventListener("online", reload);
    return () => {
      active = false;
      window.removeEventListener("online", reload);
    };
  }, []);
  return { ...(snapshot ?? empty), loading: !snapshot && !offline, offline };
}
