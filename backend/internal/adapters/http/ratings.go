package httpadapter

import (
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"
)

var codeforcesHandle = regexp.MustCompile(`^[a-zA-Z0-9_.-]{1,32}$`)

type publicRating struct {
	Handle string `json:"handle"`
	Rank   string `json:"rank"`
	Rating *int   `json:"rating"`
}

func readRating(body io.Reader, handle string) (publicRating, error) {
	var payload struct {
		Status string
		Result []publicRating
	}
	if json.NewDecoder(io.LimitReader(body, 128<<10)).Decode(&payload) != nil || payload.Status != "OK" || len(payload.Result) != 1 || !strings.EqualFold(payload.Result[0].Handle, handle) {
		return publicRating{}, problem(502, "Unable to verify this Codeforces handle.")
	}
	return payload.Result[0], nil
}

// Only send the requested public handle. Never forward LMS headers or follow redirects.
func (a *api) codeforcesRating(w http.ResponseWriter, r *http.Request) error {
	handle := r.URL.Query().Get("handle")
	if !codeforcesHandle.MatchString(handle) {
		return invalid("Enter a valid Codeforces handle.")
	}
	client := http.Client{Timeout: 6 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	req, err := http.NewRequestWithContext(r.Context(), http.MethodGet, "https://codeforces.com/api/user.info?handles="+url.QueryEscape(handle), nil)
	if err != nil {
		return err
	}
	resp, err := client.Do(req)
	if err != nil {
		return problem(502, "Codeforces is unavailable. Try again later.")
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return problem(502, "Check your Codeforces handle or try again later.")
	}
	rating, err := readRating(resp.Body, handle)
	if err != nil {
		return err
	}
	writeJSON(w, 200, rating)
	return nil
}
