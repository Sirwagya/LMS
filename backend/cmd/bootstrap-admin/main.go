// bootstrap-admin creates or promotes the first administrator account in a
// fresh deployment. Demo seeding is disabled in production and public
// registration only creates students, so this command is the supported way to
// mint the initial admin credentials.
package main

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"flag"
	"fmt"
	"log"
	"os"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	cryptoadapter "vedam/lms/internal/adapters/crypto"
	"vedam/lms/internal/domain/iam"
	"vedam/lms/internal/runtime"
	"vedam/lms/migrations"
)

const minPasswordLength = 10

func main() {
	email := flag.String("email", "", "login email for the administrator (required)")
	name := flag.String("name", "Administrator", "display name for the administrator")
	flag.Parse()

	if err := run(*email, *name); err != nil {
		log.Fatal(err)
	}
}

func run(email, name string) error {
	email = strings.ToLower(strings.TrimSpace(email))
	if email == "" || !strings.Contains(email, "@") || len(email) > 254 {
		return errors.New("bootstrap-admin requires a valid -email")
	}
	name = strings.TrimSpace(name)
	if name == "" {
		name = "Administrator"
	}

	cfg, err := runtime.LoadConfig()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	pool, err := pgxpool.New(ctx, cfg.DatabaseURL)
	if err != nil {
		return fmt.Errorf("connect database: %w", err)
	}
	defer pool.Close()
	if err := migrations.Up(ctx, pool); err != nil {
		return fmt.Errorf("run migrations: %w", err)
	}

	password, generated, err := resolvePassword()
	if err != nil {
		return err
	}
	hash, err := cryptoadapter.NewDualPasswordHasher().Hash(password)
	if err != nil {
		return fmt.Errorf("hash password: %w", err)
	}

	if _, err := pool.Exec(ctx, `
		INSERT INTO users (id, email, name, role, password_hash, profile_json)
		VALUES (gen_random_uuid()::text, $1, $2, $3, $4, '{}'::jsonb)
		ON CONFLICT (email) DO UPDATE
		SET name = EXCLUDED.name, role = EXCLUDED.role, password_hash = EXCLUDED.password_hash, updated_at = NOW()
	`, email, name, string(iam.RoleAdmin), hash); err != nil {
		return fmt.Errorf("upsert administrator: %w", err)
	}

	fmt.Printf("Administrator %s is ready.\n", email)
	if generated {
		fmt.Println("Generated password (shown once, store it now):", password)
	}
	return nil
}

func resolvePassword() (password string, generated bool, err error) {
	if value := os.Getenv("LMS_BOOTSTRAP_PASSWORD"); value != "" {
		if len(value) < minPasswordLength {
			return "", false, fmt.Errorf("LMS_BOOTSTRAP_PASSWORD must be at least %d characters", minPasswordLength)
		}
		return value, false, nil
	}
	raw := make([]byte, 18)
	if _, err := rand.Read(raw); err != nil {
		return "", false, fmt.Errorf("generate password: %w", err)
	}
	return base64.RawURLEncoding.EncodeToString(raw), true, nil
}
