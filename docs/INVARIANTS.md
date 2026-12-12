# LMS invariants and regression coverage

The baseline is commit `57c1573`. The history review covers six non-merge commits labeled as fixes or bugs on the current branch. Feature commits, external issues and unrecorded incidents may contain additional fixes.

## Machine-checked models

Run `python3 scripts/prove-invariants.py` in an environment with the `z3-solver` package. Each check asks whether the negated conclusion is satisfiable under the stated assumptions. The script checks mathematical models. The implementation tests below check their connection to the code.

- **Replay gaps.** Assume sorted positive signed 64-bit sequence numbers. For each positive witness x, the emitted intervals contain x exactly when x is at most the processed maximum and has never appeared. Initially the maximum is zero. A duplicate changes nothing. An increase from p to s adds precisely the integers strictly between p and s. Those integers exceed every earlier endpoint. Since p < s ≤ 2⁶³ − 1, p + 1 fits. The individual response expands at most 500 missing values.
- **First matching assignment.** For each stringified ID, the empty index and linear search both have no match. Each insertion preserves the earliest matching position, including collisions between numeric and string IDs. The proof assumes identical traversal order. A catalog must be replaced on refresh and treated as immutable after installation. Mutating an indexed assignment in place would leave a stale title.
- **Competition rank.** Assume rows sorted by descending points and ascending elapsed time. The first row ranks first. Every tied row has the same set of strictly better rows as its predecessor. When the score or elapsed time changes, all earlier rows are strictly better. The rank recurrence therefore counts one plus the number of strictly better rows. The proof assumes sorting is correct. Generated tests compare the result to an independent quadratic count and reverse the input.

**Reproduced counterexample.** Before the replay fix, two copies of 9223372036854775807 produced a second gap beginning at −9223372036854775808. The previous algorithm incremented the maximum before checking for duplicates. The regression lives in `backend/internal/domain/contest/properties_test.go`, alongside all 4,096 subsets of 1 through 12 supplied in reverse order with duplicates.

## History map

| Commit | Property exercised | Location |
| --- | --- | --- |
| c987d73 | Retired advisor and section fields stay out of editable profiles for all eight presence combinations | tests/properties.test.mjs |
| be72d32 | Only own catalog keys resolve. Only explicit v1 native requests qualify for bearer auth across 64 header/path combinations | tests/properties.test.mjs and backend/internal/adapters/http/security_test.go |
| b1af18d | Page number bounds and offline profile UTF-16 and platform limits | backend/internal/adapters/http/security_test.go and crates/lms-sync/src/projection.rs |
| b204b88 | Native contest routes include event batches across generated ID, resource and suffix combinations. Existing transport test checks the header on the wire | src-tauri/src/commands.rs |
| 4f4aba9 | Published breakdown wins even when empty. Legacy questions remain readable and totals agree | tests/properties.test.mjs |
| 17c0569 | Media bytes round-trip across chunk boundaries with comma-bearing codecs. MIME parameters preserve the base type | tests/properties.test.mjs and backend/internal/domain/contest/properties_test.go |

The two audit commits have partial property coverage. Remaining areas include grader isolation, worker recovery, session revocation, asset reconciliation and database authorization. Existing integration tests cover examples of these workflows. The media tests exercise encoding and parsing independently of camera hardware.

## Reproduction

Use the test prerequisites in the README. Run `npm test` and `(cd backend && go test -race -tags=integration ./...)`. For additional codec inputs run `(cd backend && go test ./internal/domain/contest -fuzz '^FuzzMediaCodecParameters$' -fuzztime=10s)`.

Run `node scripts/benchmark-lms.mjs` for synthetic lookup and encoding comparisons. The first lookup includes a new snapshot and index construction. Warm lookups reuse the same snapshot. The media measurement includes reading the blob. WebKit runtimes without native base64 use the legacy conversion. These measurements exclude rendering, network, database and recording latency.
