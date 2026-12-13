package postgres

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"

	redisadapter "vedam/lms/internal/adapters/redis"
	"vedam/lms/internal/domain/errs"
	"vedam/lms/internal/domain/iam"
)

// Sessions persists bearer/cookie session tokens in PostgreSQL when Redis is not configured.
type Sessions struct {
	tx  *TxManager
	ttl time.Duration
}

// NewSessions constructs a PostgreSQL-backed session manager with the given sliding/fixed TTL.
func NewSessions(tx *TxManager, ttl time.Duration) *Sessions {
	return &Sessions{tx: tx, ttl: ttl}
}

func sessionTokenDigest(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

func (s *Sessions) Create(ctx context.Context, userID string, role iam.Role) (string, error) {
	var raw [32]byte
	if _, err := rand.Read(raw[:]); err != nil {
		return "", err
	}
	token := hex.EncodeToString(raw[:])
	digest := sessionTokenDigest(token)
	err := s.tx.WithinTx(ctx, func(ctx context.Context) error {
		q := s.tx.Querier(ctx)
		if _, err := q.Exec(ctx, `
			DELETE FROM auth_sessions
			WHERE user_id = $1 AND expires_at <= clock_timestamp()
		`, userID); err != nil {
			return mapPGError(err)
		}
		_, err := q.Exec(ctx, `
			INSERT INTO auth_sessions (token_hash, user_id, role, expires_at)
			VALUES ($1, $2, $3, clock_timestamp() + make_interval(secs => $4))
		`, digest, userID, string(role), s.ttl.Seconds())
		return mapPGError(err)
	})
	if err != nil {
		return "", err
	}
	return token, nil
}

func (s *Sessions) Lookup(ctx context.Context, token string) (redisadapter.Session, error) {
	if len(token) != 64 {
		return redisadapter.Session{}, errs.ErrUnauthorized
	}
	var userID, role string
	err := s.tx.Querier(ctx).QueryRow(ctx, `
		SELECT user_id, role
		FROM auth_sessions
		WHERE token_hash = $1 AND expires_at > clock_timestamp()
	`, sessionTokenDigest(token)).Scan(&userID, &role)
	if errors.Is(err, pgx.ErrNoRows) {
		return redisadapter.Session{}, errs.ErrUnauthorized
	}
	if err != nil {
		return redisadapter.Session{}, mapPGError(err)
	}
	return redisadapter.Session{UserID: userID, Role: iam.Role(role)}, nil
}

func (s *Sessions) Refresh(ctx context.Context, token string) (redisadapter.Session, error) {
	if len(token) != 64 {
		return redisadapter.Session{}, errs.ErrUnauthorized
	}
	var userID, role string
	err := s.tx.Querier(ctx).QueryRow(ctx, `
		UPDATE auth_sessions
		SET expires_at = clock_timestamp() + make_interval(secs => $2)
		WHERE token_hash = $1 AND expires_at > clock_timestamp()
		RETURNING user_id, role
	`, sessionTokenDigest(token), s.ttl.Seconds()).Scan(&userID, &role)
	if errors.Is(err, pgx.ErrNoRows) {
		return redisadapter.Session{}, errs.ErrUnauthorized
	}
	if err != nil {
		return redisadapter.Session{}, mapPGError(err)
	}
	return redisadapter.Session{UserID: userID, Role: iam.Role(role)}, nil
}

func (s *Sessions) Revoke(ctx context.Context, userID, token string) error {
	_, err := s.tx.Querier(ctx).Exec(ctx, `
		DELETE FROM auth_sessions
		WHERE token_hash = $1 AND user_id = $2
	`, sessionTokenDigest(token), userID)
	return mapPGError(err)
}

func (s *Sessions) RevokeAll(ctx context.Context, userID string) error {
	_, err := s.tx.Querier(ctx).Exec(ctx, `
		DELETE FROM auth_sessions
		WHERE user_id = $1
	`, userID)
	return mapPGError(err)
}
