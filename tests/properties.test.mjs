import { test } from "node:test";
import assert from "node:assert/strict";
import { hydrateAcademic } from "../src/data/lmsData.ts";
import { assignmentTitle } from "../src/portal/staff/selectors.ts";
import { blobToBase64, encodeLegacyBytes } from "../src/portal/contests/mediaEncoding.ts";
import { reportQuestions, questionBreakdownTotals } from "../src/portal/contests/report.ts";
import { currentProfileFields } from "../src/utils/profile.ts";
import { resolveLearningRoute } from "../src/utils/learningRoutes.ts";

test("catalog refresh preserves first-match lookup and removes stale IDs", () => {
  for (let seed = 64; seed >= 0; seed--) {
    const assignments = Array.from({ length: seed }, (_, i) => ({
      id: i % 2 ? String(i % 17) : i % 17, title: seed + "-" + i,
    }));
    const lecturesBySubject = { A: [{ assignments }], B: [{ assignments: assignments.toReversed() }] };
    hydrateAcademic({ lecturesBySubject, semesterSubjects: {}, drawerNotices: [],
      contestSummary: {}, fees: [], recentContests: [], demoWeek: { days: {}, published: false, start: "" } });
    for (let i = 0; i < 20; i++) {
      assert.equal(assignmentTitle(String(i)), assignments.find(a => String(a.id) === String(i))?.title);
    }
  }
});

test("17c0569 media bytes survive codec commas and chunk boundaries", async () => {
  for (const length of [0, 1, 2, 3, 8191, 8192, 8193, 16384, 642501]) {
    const bytes = Uint8Array.from({ length }, (_, i) => (i * 73 + length) % 256);
    const expected = Buffer.from(bytes).toString("base64");
    assert.equal(encodeLegacyBytes(bytes), expected);
    for (const type of ['video/mp4; codecs="avc1.42E01E, mp4a.40.2"', "video/webm;codecs=vp8,opus"]) {
      assert.equal(await blobToBase64(new Blob([bytes], { type })), expected);
    }
  }
});

test("4f4aba9 published breakdown takes precedence even when empty", () => {
  for (let n = 0; n < 100; n++) {
    const breakdown = Array.from({ length: n }, (_, i) => ({
      kind: i % 2 ? "coding" : "mcq", earnedPoints: i, possiblePoints: n,
    }));
    const report = { breakdown, questions: [{ kind: "coding", points: 500 }] };
    assert.deepEqual(reportQuestions(report), breakdown);
    assert.deepEqual(reportQuestions({ questions: breakdown }), breakdown);
    assert.deepEqual(reportQuestions({}), []);
    const totals = questionBreakdownTotals(report);
    assert.equal(totals.mcqCount + totals.codingCount, n);
    assert.equal(totals.mcqEarned + totals.codingEarned, n * (n - 1) / 2 || 0);
    assert.equal(totals.mcqPossible + totals.codingPossible, n * n);
  }
});

test("c987d73 retired fields stay out of profile edits", () => {
  for (let mask = 0; mask < 8; mask++) {
    const kept = { name: String(mask), platforms: [], other: mask };
    const profile = { ...kept };
    ["sectionBadge", "section", "advisor"].forEach((key, i) => {
      if (mask & (1 << i)) profile[key] = "legacy";
    });
    assert.deepEqual(currentProfileFields(Object.freeze(profile)), kept);
  }
});

test("be72d32 only own subject keys resolve", () => {
  const catalog = Object.create({ inherited: [] });
  for (const key of [...Object.getOwnPropertyNames(Object.prototype), "inherited"]) {
    assert.equal(resolveLearningRoute("/subjects/" + key, catalog), undefined);
    assert.equal(resolveLearningRoute("/subjects/" + key + "/lectures/1", catalog), undefined);
  }
});
