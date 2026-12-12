package contest

import (
	"math"
	"slices"
	"strconv"
	"testing"
	"testing/quick"
)

func TestReplayGaps(t *testing.T) {
	// All subsets of 1..12, supplied backwards with duplicates.
	for mask := 0; mask < 1<<12; mask++ {
		var seq, want []int64
		var highest int64
		for i := int64(12); i > 0; i-- {
			if mask&(1<<(i-1)) != 0 {
				highest = max(highest, i)
				seq = append(seq, i, i)
			}
		}
		for i := int64(1); i <= highest; i++ {
			if mask&(1<<(i-1)) == 0 {
				want = append(want, i)
			}
		}
		original := slices.Clone(seq)
		hi, got := MissingSeqs(seq)
		if hi != highest || !slices.Equal(got, want) || !slices.Equal(original, seq) {
			t.Fatalf("seq=%v got %d %v want %d %v", original, hi, got, highest, want)
		}
	}
	const last = math.MaxInt64
	if got := MissingIntervals([]int64{last, last}); !slices.Equal(got, []SequenceGap{{FromSeq: 1, ToSeq: last - 1}}) {
		t.Fatalf("duplicate maximum: %v", got)
	}
	hi, missing := MissingSeqs([]int64{last})
	if hi != last || len(missing) != 500 || missing[499] != 500 {
		t.Fatalf("unexpected gap cap: %v", missing)
	}
}

func TestCompetitionRanks(t *testing.T) {
	check := func(scores []byte) bool {
		candidates := make([]RankCandidate, len(scores))
		for i, s := range scores {
			candidates[i] = RankCandidate{AttemptID: strconv.Itoa(i), Points: int(s % 5), ElapsedMs: int64(s % 3)}
		}
		before := slices.Clone(candidates)
		rows := RankLeaderboard(candidates)
		for _, row := range rows {
			rank := 1
			for _, c := range before {
				if c.Points > row.Points || c.Points == row.Points && c.ElapsedMs < row.ElapsedMs {
					rank++
				}
			}
			if row.Rank != rank {
				return false
			}
		}
		slices.Reverse(before)
		return len(rows) == len(scores) && slices.Equal(rows, RankLeaderboard(before))
	}
	if err := quick.Check(check, nil); err != nil {
		t.Fatal(err)
	}
}

func FuzzMediaCodecParameters(f *testing.F) {
	f.Add("avc1.42E01E, mp4a.40.2")
	f.Add("vp8,opus")
	f.Fuzz(func(t *testing.T, codec string) {
		for base, ext := range proctorMediaExtensions {
			got, suffix, ok := NormalizeProctorMediaType(base + "; codecs=" + codec)
			if !ok || got != base || suffix != ext {
				t.Fatalf("%q: %q %q", base, got, suffix)
			}
		}
	})
}
