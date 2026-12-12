package httpadapter

import (
	"strings"
	"testing"
)

func TestRatingMatchesRequestedHandle(t *testing.T) {
	for _, test := range []struct {
		raw   string
		valid bool
	}{
		{`{"status":"OK","result":[{"handle":"Test","rating":1500}]}`, true},
		{`{"status":"OK","result":[{"handle":"test"}]}`, true},
		{`{"status":"OK","result":[{"handle":"other"}]}`, false},
		{`{"status":"FAILED","result":[]}`, false},
		{"", false},
	} {
		if _, err := readRating(strings.NewReader(test.raw), "test"); (err == nil) != test.valid {
			t.Fatalf("%q: %v", test.raw, err)
		}
	}
}
