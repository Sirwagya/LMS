import { test } from "node:test";
import assert from "node:assert/strict";
import { studentPath, sessionDestination } from "../src/utils/studentRoutes.ts";

test("student bookmarks support original and local URLs", () => {
  for (const [path, expected] of Object.entries({
    "/home": "/dashboard",
    "/profile": "/account",
    "/fees": "/fees",
    "/fees/transactions": "/transactions",
    "/insights/performance": "/performance",
    "/subjects/SD": "/subjects/SD",
  }))
    assert.equal(studentPath(path), expected);
});
test("class links validate offering, session and question together", () => {
  const resolve = (path) =>
    sessionDestination(
      path,
      [
        { courseOfferingId: 31, courseCode: "SD" },
        { courseOfferingId: 22, courseCode: "A" },
      ],
      [{ id: 1302, lectureId: 40, courseOfferingId: 31 }],
      { SD: [{ id: 40, assignments: [{ id: "q" }] }], A: [] },
    );
  assert.equal(resolve("/sessions?courseOfferingId=31"), "/subjects/SD");
  assert.equal(
    resolve("/sessions/1302?courseOfferingId=31&attendanceStatus=Absent"),
    "/subjects/SD/lectures/40",
  );
  assert.equal(
    resolve("/sessions/1302/q"),
    "/subjects/SD/lectures/40/assignments/q",
  );
  for (const path of [
    "/sessions/1302?courseOfferingId=22",
    "/sessions/1302/other",
    "/sessions/99/q",
    "/sessions",
    "/sessions?courseOfferingId=0",
  ])
    assert.equal(resolve(path), undefined);
});
