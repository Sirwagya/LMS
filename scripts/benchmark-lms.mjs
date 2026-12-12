import { blobToBase64, encodeLegacyBytes } from "../src/portal/contests/mediaEncoding.ts";
import assert from "node:assert/strict";
import { hydrateAcademic } from "../src/data/lmsData.ts";
import { assignmentTitle } from "../src/portal/staff/selectors.ts";

const catalog = Object.fromEntries(Array.from({ length: 20 }, (_, course) =>
  [course, Array.from({ length: 25 }, (_, lecture) => ({
    assignments: Array.from({ length: 4 }, (_, index) => {
      const id = 100 * course + 4 * lecture + index;
      return { id, title: "Assignment " + id };
    }),
  }))]));
const ids = Array.from({ length: 25 }, (_, i) => String((i * 389) % 2000));
const original = () => ids.map(id => Object.values(catalog).flat()
  .flatMap(l => l.assignments).find(a => String(a.id) === id)?.title);
const indexed = () => ids.map(assignmentTitle);
function cold() {
  hydrateAcademic({ lecturesBySubject: { ...catalog }, semesterSubjects: {}, drawerNotices: [],
    fees: [], recentContests: [], demoWeek: { start: "", published: false, days: {} }, contestSummary: {} });
  return indexed();
}
function median(fn, iterations) {
  const samples = [];
  for (let i = 0; i < 13; i++) {
    const start = performance.now();
    for (let j = 0; j < iterations; j++) fn();
    samples.push((performance.now() - start) * 1000 / iterations);
  }
  return samples.sort((a, b) => a - b)[6];
}
assert.deepEqual(cold(), original());
assert.deepEqual(indexed(), original());
const before = median(original, 10);
const first = median(cold, 100);
const warm = median(indexed, 10000);
console.log("25 assignment titles, 2,000 assignments. Median microseconds per page");
console.table({ original: before, first, warm, firstSpeedup: before/first, warmSpeedup: before/warm });

async function medianEncode(fn) {
  const samples = [];
  for (let i = 0; i < 21; i++) {
    const start = performance.now();
    await fn();
    samples.push(performance.now() - start);
  }
  return samples.sort((a, b) => a - b)[10];
}

// Ten seconds at the configured 450 kb/s video and 64 kb/s audio targets.
const blob = new Blob([Uint8Array.from({ length: 642500 }, (_, i) => i % 256)]);
const legacy = async () => encodeLegacyBytes(new Uint8Array(await blob.arrayBuffer()));
const current = () => blobToBase64(blob);
assert.equal(await current(), await legacy());
const oldMs = await medianEncode(legacy);
const newMs = await medianEncode(current);
console.log("Median milliseconds to encode a 642,500-byte blob");
console.table({ oldMs, newMs, speedup: oldMs / newMs });
