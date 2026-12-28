package main

import (
	"bufio"
	"bytes"
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"math"
	"net"
	"net/http"
	"os"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/noorai-labs/bloom-med/chat/worker/internal/control"
	"github.com/noorai-labs/bloom-med/chat/worker/internal/control/controltest"
)

type sample struct {
	kind         string
	first, total time.Duration
}

func main() {
	target := flag.String("url", "http://127.0.0.1:8460", "worker address")
	listen := flag.String("control", "127.0.0.1:8461", "address of the built-in fake control server; the worker's CHAT_CONTROL_URL must point here")
	delay := flag.Duration("control-delay", 50*time.Millisecond, "delay of each fake control answer")
	concurrency := flag.Int("c", 32, "requests at the same time")
	total := flag.Int("n", 320, "requests in total")
	flag.Usage = func() {
		fmt.Fprintln(flag.CommandLine.Output(), "Start a worker with CHAT_ALLOW_MOCK=true, CHAT_MODELS=mock:mock and the same CHAT_WORKER_SECRETS as this tool, then run it.")
		flag.PrintDefaults()
	}
	flag.Parse()
	secret, _, _ := strings.Cut(os.Getenv("CHAT_WORKER_SECRETS"), ",")
	if len(secret) < 32 || *concurrency < 1 || *total < 1 {
		log.Fatal("set CHAT_WORKER_SECRETS (32 characters or more) and positive -c and -n")
	}
	fake := &controltest.Server{Secrets: []string{secret}, Delay: *delay}
	ln, err := net.Listen("tcp", *listen)
	if err != nil {
		log.Fatal(err)
	}
	go func() { log.Fatal(http.Serve(ln, fake)) }()

	client := &http.Client{Timeout: 2 * time.Minute, Transport: &http.Transport{MaxIdleConnsPerHost: *concurrency}}
	jobs := make(chan int)
	samples := make([]sample, *total)
	var wg sync.WaitGroup
	started := time.Now()
	for range *concurrency {
		wg.Go(func() {
			for i := range jobs {
				samples[i] = ask(client, *target, secret, i)
			}
		})
	}
	for i := range *total {
		jobs <- i
	}
	close(jobs)
	wg.Wait()
	elapsed := time.Since(started)

	counts := map[string]int{}
	var first, whole []time.Duration
	for _, s := range samples {
		counts[s.kind]++
		if s.kind == "ok" {
			first, whole = append(first, s.first), append(whole, s.total)
		}
	}
	fmt.Printf("requests %d, concurrency %d, elapsed %s\n", *total, *concurrency, elapsed.Round(time.Millisecond))
	fmt.Printf("ok %d, busy (503) %d, failed %d, saved %d\n", counts["ok"], counts["busy"], counts["failed"], len(fake.Turns()))
	fmt.Printf("first text p50 %s, p95 %s\n", quantile(first, 0.5), quantile(first, 0.95))
	fmt.Printf("total      p50 %s, p95 %s\n", quantile(whole, 0.5), quantile(whole, 0.95))
	if counts["failed"] > 0 {
		os.Exit(1)
	}
}

func ask(client *http.Client, target, secret string, i int) sample {
	failed := sample{kind: "failed"}
	message := "What can you do?"
	if i%2 == 1 {
		message = "Show my medicines"
	}
	body, _ := json.Marshal(map[string]any{
		"requestId": fmt.Sprintf("load-%06d", i), "conversationId": fmt.Sprintf("cc_load%d", i), "language": "en-IN", "timeZone": "Asia/Kolkata",
		"now": time.Now().UnixMilli(), "pass": "pass-load", "turns": []map[string]string{{"role": "user", "channel": "chat", "text": message}},
	})
	req, err := http.NewRequest(http.MethodPost, strings.TrimRight(target, "/")+"/v1/reply", bytes.NewReader(body))
	if err != nil {
		return failed
	}
	control.SetHeaders(req, secret, body)
	started := time.Now()
	res, err := client.Do(req)
	if err != nil {
		return failed
	}
	defer res.Body.Close()
	if res.StatusCode == http.StatusServiceUnavailable {
		return sample{kind: "busy"}
	}
	s := failed
	sc := bufio.NewScanner(res.Body)
	for sc.Scan() {
		switch sc.Text() {
		case "event: text":
			if s.first == 0 {
				s.first = time.Since(started)
			}
		case "event: done":
			s.kind = "ok"
		}
	}
	s.total = time.Since(started)
	return s
}

func quantile(d []time.Duration, q float64) time.Duration {
	if len(d) == 0 {
		return 0
	}
	slices.Sort(d)
	return d[int(math.Ceil(q*float64(len(d))))-1].Round(time.Millisecond)
}
