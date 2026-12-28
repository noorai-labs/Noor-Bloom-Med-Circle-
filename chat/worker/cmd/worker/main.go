package main

import (
	"context"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"
	_ "time/tzdata"

	"github.com/noorai-labs/bloom-med/chat/worker/internal/agent"
	"github.com/noorai-labs/bloom-med/chat/worker/internal/control"
	"github.com/noorai-labs/bloom-med/chat/worker/internal/models"
	"github.com/noorai-labs/bloom-med/chat/worker/internal/server"
)

const (
	replyDeadline = 80 * time.Second
	saveDeadline  = 105 * time.Second
	firstToken    = 10 * time.Second
	attemptTotal  = 45 * time.Second
	drainNotice   = 3 * time.Second
	drainLimit    = saveDeadline + 5*time.Second
)

func main() {
	if len(os.Args) > 1 && os.Args[1] == "healthcheck" {
		os.Exit(healthcheck())
	}
	log := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	cfg := load(os.Getenv)
	ln, err := net.Listen("tcp", cfg.listen)
	if err == nil {
		err = serve(ctx, cfg, ln, drainNotice, log)
	}
	if err != nil {
		log.Error("chat worker stopped", "error", err.Error())
		os.Exit(1)
	}
}

func serve(ctx context.Context, cfg config, ln net.Listener, notice time.Duration, log *slog.Logger) error {
	var a *agent.Agent
	if len(cfg.problems) == 0 {
		a = &agent.Agent{
			Chain:         &models.Chain{Entries: cfg.entries, FirstToken: firstToken, Total: attemptTotal},
			Control:       &control.Client{BaseURL: cfg.controlURL, Secret: cfg.secrets[0], HTTP: cfg.client},
			Log:           log,
			ReplyDeadline: replyDeadline,
			SaveDeadline:  saveDeadline,
		}
	} else {
		log.Error("chat worker is not configured", "settings", strings.Join(cfg.problems, ", "))
	}
	if len(cfg.skipped) > 0 {
		log.Warn("models skipped: no key, or mock not allowed", "providers", strings.Join(cfg.skipped, ", "))
	}
	handler := server.New(a, cfg.secrets, cfg.maxReplies, log)
	srv := &http.Server{
		Handler:           handler,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       10 * time.Second,
		IdleTimeout:       90 * time.Second,
		MaxHeaderBytes:    32 << 10,
		ErrorLog:          slog.NewLogLogger(log.Handler(), slog.LevelWarn),
	}
	failed := make(chan error, 1)
	go func() { failed <- srv.Serve(ln) }()
	log.Info("chat worker started", "listen", ln.Addr().String(), "maxReplies", cfg.maxReplies, "models", len(cfg.entries))
	select {
	case err := <-failed:
		return err
	case <-ctx.Done():
	}
	handler.Drain()
	log.Info("chat worker draining")
	time.Sleep(notice)
	sctx, cancel := context.WithTimeout(context.Background(), drainLimit)
	defer cancel()
	err := srv.Shutdown(sctx)
	log.Info("chat worker drained", "complete", err == nil)
	return err
}
