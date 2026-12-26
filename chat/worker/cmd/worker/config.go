package main

import (
	"cmp"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/noorai-labs/bloom-med/chat/worker/internal/models"
)

type config struct {
	listen     string
	controlURL string
	secrets    []string
	entries    []*models.Entry
	maxReplies int
	client     *http.Client
	problems   []string
	skipped    []string
}

var modelName = regexp.MustCompile(`^[A-Za-z0-9._-]+$`)

func split(s string) []string {
	return strings.FieldsFunc(s, func(r rune) bool { return r == ',' || r == ' ' })
}

func load(env func(string) string) config {
	c := config{listen: cmp.Or(env("CHAT_LISTEN_ADDR"), ":8460"), maxReplies: 32}
	bad := func(name string) { c.problems = append(c.problems, name) }
	mock := env("CHAT_ALLOW_MOCK") == "true"

	c.controlURL = strings.TrimRight(env("CHAT_CONTROL_URL"), "/")
	u, err := url.Parse(c.controlURL)
	if err != nil || u.Host == "" || u.Scheme != "https" && !(u.Scheme == "http" && (mock || loopback(u.Hostname()))) {
		bad("CHAT_CONTROL_URL")
	}
	for _, s := range split(env("CHAT_WORKER_SECRETS")) {
		if len(s) >= 32 {
			c.secrets = append(c.secrets, s)
		}
	}
	if len(c.secrets) == 0 {
		bad("CHAT_WORKER_SECRETS")
	}
	if v := env("CHAT_MAX_REPLIES"); v != "" {
		if c.maxReplies, err = strconv.Atoi(v); err != nil || c.maxReplies < 1 {
			c.maxReplies = 1
			bad("CHAT_MAX_REPLIES")
		}
	}
	c.client = &http.Client{
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		Transport: &http.Transport{
			Proxy:               http.ProxyFromEnvironment,
			DialContext:         (&net.Dialer{Timeout: 5 * time.Second, KeepAlive: 30 * time.Second}).DialContext,
			ForceAttemptHTTP2:   true,
			TLSHandshakeTimeout: 5 * time.Second,
			IdleConnTimeout:     90 * time.Second,
			MaxIdleConns:        4 * c.maxReplies,
			MaxIdleConnsPerHost: c.maxReplies,
			MaxConnsPerHost:     2 * c.maxReplies,
		},
	}
	for _, m := range split(cmp.Or(env("CHAT_MODELS"), "sarvam:sarvam-105b,gemini:gemini-3.1-flash-lite")) {
		provider, model, _ := strings.Cut(m, ":")
		entry := &models.Entry{Provider: provider, Model: model}
		if !modelName.MatchString(model) {
			bad("CHAT_MODELS")
			continue
		}
		key := ""
		switch provider {
		case "sarvam":
			key = env("SARVAM_API_KEY")
			entry.Client = &models.Sarvam{Key: key, HTTP: c.client}
		case "gemini":
			key = env("GEMINI_API_KEY")
			entry.Client = &models.Gemini{Key: key, ThinkingLevel: "low", HTTP: c.client}
		case "mock":
			if mock {
				key = "mock"
			}
			entry.Client = &models.Mock{FirstToken: 300 * time.Millisecond, TokenGap: 20 * time.Millisecond}
		default:
			bad("CHAT_MODELS")
			continue
		}
		if key == "" {
			c.skipped = append(c.skipped, provider)
			continue
		}
		c.entries = append(c.entries, entry)
	}
	if len(c.entries) == 0 {
		bad(fmt.Sprintf("no usable model (%s)", strings.Join(c.skipped, ", ")))
	}
	return c
}

func loopback(host string) bool {
	ip := net.ParseIP(host)
	return host == "localhost" || ip != nil && ip.IsLoopback()
}

func healthcheck() int {
	_, port, err := net.SplitHostPort(cmp.Or(os.Getenv("CHAT_LISTEN_ADDR"), ":8460"))
	if err != nil {
		return 1
	}
	res, err := (&http.Client{Timeout: 3 * time.Second}).Get("http://127.0.0.1:" + port + "/healthz")
	if err != nil {
		return 1
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return 1
	}
	return 0
}
