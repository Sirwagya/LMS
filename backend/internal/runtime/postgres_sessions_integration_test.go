//go:build integration

package runtime

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	cryptoadapter "vedam/lms/internal/adapters/crypto"
	"vedam/lms/internal/domain/contest"
	"vedam/lms/internal/seed"
)

func TestPostgresSessionsWithoutRedis(t *testing.T) {
	ctx := t.Context()
	root, err := filepath.Abs("../../..")
	if err != nil {
		t.Fatal(err)
	}
	data := t.TempDir()
	source := contestDatabaseURL()
	control, err := pgxpool.New(ctx, source)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(control.Close)

	schema := "lms_pg_sess_" + strings.ReplaceAll(uuid.NewString(), "-", "")
	quoted := pgx.Identifier{schema}.Sanitize()
	if _, err := control.Exec(ctx, "CREATE SCHEMA "+quoted); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		cleanup, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if _, err := control.Exec(cleanup, "DROP SCHEMA "+quoted+" CASCADE"); err != nil {
			t.Error(err)
		}
	})

	dbURL, err := url.Parse(source)
	if err != nil {
		t.Fatal(err)
	}
	query := dbURL.Query()
	query.Set("search_path", schema+",public")
	dbURL.RawQuery = query.Encode()

	cfg := Config{
		DatabaseURL:      dbURL.String(),
		RedisURL:         "",
		Assets:           filepath.Join(data, "assets"),
		Web:              filepath.Join(root, "dist"),
		SessionTTL:       24 * time.Hour,
		SessionSliding:   true,
		ContestAuthoring: true,
		ContestAttempts:  true,
		ContestIntegrity: true,
		ContestResults:   true,
	}
	rt, err := Open(ctx, cfg, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(rt.Close)
	if err := seed.Run(ctx, rt.DB, cryptoadapter.NewDualPasswordHasher()); err != nil {
		t.Fatal(err)
	}
	handler, closeFiles, err := rt.Handler()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(closeFiles)
	server := httptest.NewServer(handler)
	t.Cleanup(server.Close)
	api := liveAPI{rt, server.URL}

	// Health endpoint must report db=up, redis=disabled with status 200.
	healthRes := requireStatus(t, api, http.StatusOK, http.MethodGet, "/api/health", "", "", nil)
	healthBody := decode[map[string]any](t, healthRes)
	if healthBody["redis"] != "disabled" || healthBody["db"] != "up" {
		t.Fatalf("unexpected health response: %#v", healthBody)
	}

	// Native bearer login stores session in auth_sessions (PostgreSQL) and authenticates requests.
	loginRes, err := api.callWithHeaders(ctx, http.MethodPost, "/api/v1/login", "", "", map[string]string{
		"email":    "student@vedam.local",
		"password": "VedamLocal123!",
	}, map[string]string{"X-LMS-Auth": "bearer"})
	if err != nil || loginRes.status != http.StatusOK {
		t.Fatalf("native login failed: status=%d err=%v raw=%s", loginRes.status, err, loginRes.raw)
	}
	loginData := decode[struct {
		Token string `json:"token"`
	}](t, loginRes)
	if len(loginData.Token) != 64 {
		t.Fatalf("expected 64-char token, got %q", loginData.Token)
	}

	// Authenticated endpoints work without Redis.
	requireStatus(t, api, http.StatusOK, http.MethodGet, "/api/v1/bootstrap", loginData.Token, "", nil)
	statusRes := requireStatus(t, api, http.StatusOK, http.MethodGet, "/api/v1/contests/status", loginData.Token, "", nil)
	flags := decode[map[string]bool](t, statusRes)
	if !flags["enabled"] || !flags["attemptsEnabled"] || !flags["integrityEnabled"] || !flags["resultsEnabled"] {
		t.Fatalf("expected contest flags enabled, got %#v", flags)
	}

	// Teacher login & contest creation work without Redis.
	teacherRes, err := api.callWithHeaders(ctx, http.MethodPost, "/api/v1/login", "", "", map[string]string{
		"email":    "teacher@vedam.local",
		"password": "VedamLocal123!",
	}, map[string]string{"X-LMS-Auth": "bearer"})
	if err != nil || teacherRes.status != http.StatusOK {
		t.Fatalf("teacher native login failed: status=%d err=%v", teacherRes.status, err)
	}
	teacherToken := decode[struct {
		Token string `json:"token"`
	}](t, teacherRes).Token

	now := time.Now().UTC()
	chosen := 0
	created := decode[contest.Record](t, requireStatus(t, api, http.StatusCreated, http.MethodPost, "/api/v1/staff/contests", teacherToken, "", map[string]any{
		"draft": contest.Draft{
			Title:           "Neon Only Contest",
			Instructions:    "Postgres session validation",
			OpensAt:         now.Add(time.Hour),
			ClosesAt:        now.Add(3 * time.Hour),
			DurationMinutes: 30,
			StudentIDs:      []string{},
			Questions: []contest.Question{
				{Kind: "mcq", Prompt: "1+1?", Points: 5, Choices: []string{"2", "3"}, CorrectChoice: &chosen},
			},
		},
	}))
	if created.ID == "" {
		t.Fatal("expected created contest ID")
	}

	// Revoking session deletes the Postgres session row cleanly.
	requireStatus(t, api, http.StatusOK, http.MethodPost, "/api/v1/session/revoke", loginData.Token, "", map[string]any{})
	requireStatus(t, api, http.StatusUnauthorized, http.MethodGet, "/api/v1/bootstrap", loginData.Token, "", nil)

	_ = os.Getenv("TEST_DATABASE_URL")
}
