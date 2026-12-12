package session

import (
	"context"
	"os"
	"testing"
	"time"

	"github.com/redis/go-redis/v9"
)

func guard(t *testing.T, s Store) {
	ctx := context.Background()
	id := "vs_guard_" + time.Now().Format("150405.000")
	save := func(g, q int) bool {
		ok, err := s.Save(ctx, &State{SessionID: id, Generation: g, Seq: q}, time.Minute)
		if err != nil {
			t.Fatal(err)
		}
		return ok
	}
	if !save(1, 1) || !save(1, 2) {
		t.Fatal("newer checkpoints must save")
	}
	if save(1, 2) || save(1, 1) {
		t.Fatal("same or older seq accepted")
	}
	if !save(2, 1) {
		t.Fatal("new generation must save")
	}
	if save(1, 9) {
		t.Fatal("stale generation replaced the new owner's checkpoint")
	}
	st, err := s.Load(ctx, id)
	if err != nil || st.Generation != 2 || st.Seq != 1 {
		t.Fatalf("load %+v %v", st, err)
	}
	_ = s.Delete(ctx, id)
	if _, err := s.Load(ctx, id); err != ErrNotFound {
		t.Fatal("delete failed")
	}
}

func TestMemoryGuard(t *testing.T) { guard(t, &Memory{}) }

func TestRedisGuard(t *testing.T) {
	url := os.Getenv("REDIS_URL")
	if url == "" {
		t.Skip("REDIS_URL not set")
	}
	opt, err := redis.ParseURL(url)
	if err != nil {
		t.Fatal(err)
	}
	guard(t, &Redis{C: redis.NewClient(opt)})
}
