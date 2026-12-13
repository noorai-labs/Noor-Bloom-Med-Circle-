// Package session keeps provider-neutral conversation state and its short-lived
// Redis checkpoints. Redis only enables resume: it never authorizes anything.
package session

import (
	"context"
	"encoding/json"
	"errors"
	"sync"
	"time"

	"github.com/noorai-labs/bloom-med/voice/worker/internal/providers/llm"
	"github.com/redis/go-redis/v9"
)

// Operation is a booking request whose outcome must be reconciled after resume.
type Operation struct {
	ID     string `json:"id"`
	Status string `json:"status"` // sent | Requested | Confirmed | unavailable | unknown
}

// State is the checkpoint. No audio, grants, credentials or record contents.
type State struct {
	SessionID     string           `json:"sessionId"`
	Generation    int              `json:"generation"`
	Seq           int              `json:"seq"`
	Language      string           `json:"language"`
	Task          string           `json:"task,omitempty"`
	PolicyVersion string           `json:"policyVersion"`
	RouteVersion  int              `json:"routeVersion"`
	History       []llm.Message    `json:"history"`
	Operations    []Operation      `json:"operations,omitempty"`
	LastOptions   []map[string]any `json:"lastOptions,omitempty"`
}

type Store interface {
	// Save writes only if (generation, seq) is newer than what is stored.
	Save(ctx context.Context, s *State, ttl time.Duration) (bool, error)
	Load(ctx context.Context, sessionID string) (*State, error)
	Delete(ctx context.Context, sessionID string) error
}

var ErrNotFound = errors.New("checkpoint not found")

func key(id string) string { return "voice:cp:" + id }

// Redis stores one hash per session: generation, seq and data. The Lua guard keeps
// a stale worker from replacing a newer owner's checkpoint.
type Redis struct{ C *redis.Client }

var saveScript = redis.NewScript(`
local g = tonumber(redis.call('HGET', KEYS[1], 'g') or '0')
local s = tonumber(redis.call('HGET', KEYS[1], 's') or '0')
local ng, ns = tonumber(ARGV[1]), tonumber(ARGV[2])
if g > ng or (g == ng and s >= ns) then return 0 end
redis.call('HSET', KEYS[1], 'g', ng, 's', ns, 'd', ARGV[3])
redis.call('PEXPIRE', KEYS[1], ARGV[4])
return 1`)

func (r *Redis) Save(ctx context.Context, s *State, ttl time.Duration) (bool, error) {
	data, err := json.Marshal(s)
	if err != nil {
		return false, err
	}
	n, err := saveScript.Run(ctx, r.C, []string{key(s.SessionID)}, s.Generation, s.Seq, data, ttl.Milliseconds()).Int()
	return n == 1, err
}

func (r *Redis) Load(ctx context.Context, id string) (*State, error) {
	data, err := r.C.HGet(ctx, key(id), "d").Bytes()
	if errors.Is(err, redis.Nil) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	var s State
	return &s, json.Unmarshal(data, &s)
}

func (r *Redis) Delete(ctx context.Context, id string) error { return r.C.Del(ctx, key(id)).Err() }

// TryLock implements router.ProbeLock across the fleet.
func (r *Redis) TryLock(ctx context.Context, k string, ttl time.Duration) bool {
	ok, err := r.C.SetNX(ctx, k, "1", ttl).Result()
	return err == nil && ok
}

// Memory is for development and tests only: no resume across processes.
type Memory struct {
	mu sync.Mutex
	m  map[string]memEntry
}

type memEntry struct {
	data    []byte
	g, s    int
	expires time.Time
}

func (m *Memory) Save(_ context.Context, s *State, ttl time.Duration) (bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.m == nil {
		m.m = map[string]memEntry{}
	}
	cur, ok := m.m[s.SessionID]
	if ok && time.Now().Before(cur.expires) && (cur.g > s.Generation || (cur.g == s.Generation && cur.s >= s.Seq)) {
		return false, nil
	}
	data, err := json.Marshal(s)
	if err != nil {
		return false, err
	}
	m.m[s.SessionID] = memEntry{data: data, g: s.Generation, s: s.Seq, expires: time.Now().Add(ttl)}
	return true, nil
}

func (m *Memory) Load(_ context.Context, id string) (*State, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	e, ok := m.m[id]
	if !ok || time.Now().After(e.expires) {
		return nil, ErrNotFound
	}
	var s State
	return &s, json.Unmarshal(e.data, &s)
}

func (m *Memory) Delete(_ context.Context, id string) error {
	m.mu.Lock()
	delete(m.m, id)
	m.mu.Unlock()
	return nil
}
