// Command smoketest chains the worker's real provider adapters with live keys:
// Cartesia speaks a caller sentence, Deepgram transcribes it, Gemini replies with
// the production system prompt and tools, Cartesia speaks the reply.
// It needs no app, WebRTC or control plane, and books nothing (tool calls are only printed).
//
//	set -a; . ./.env; set +a; ./smoketest -lang en-IN -say "I want to book a doctor for fever tomorrow"
package main

import (
	"cmp"
	"context"
	"encoding/binary"
	"flag"
	"fmt"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/noorai-labs/bloom-med/voice/worker/internal/pipeline"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/providers/asr"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/providers/llm"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/providers/tts"
	"github.com/noorai-labs/bloom-med/voice/worker/internal/tools"
)

func main() {
	lang := flag.String("lang", "en-IN", "language the caller speaks: en-IN | hi-IN | te-IN | kn-IN")
	callLang := flag.String("call-lang", "", "the call's current language in the prompt (default: -lang)")
	say := flag.String("say", "I want to book a doctor for fever tomorrow morning", "what the simulated caller says")
	asrModel := flag.String("asr", "nova-3", "Deepgram model")
	llmProvider := flag.String("llm-provider", "gemini", "gemini | sarvam")
	llmModel := flag.String("llm", "", "LLM model (default gemini-3.1-flash-lite, or sarvam-105b)")
	ttsModel := flag.String("tts", "sonic-3.6", "Cartesia model")
	flag.Parse()
	env := func(k, d string) string {
		if v := os.Getenv(k); v != "" {
			return v
		}
		return d
	}
	voice := env("CARTESIA_VOICE_ID", "")
	if voice == "" || os.Getenv("DEEPGRAM_API_KEY") == "" || os.Getenv("CARTESIA_API_KEY") == "" {
		fail("set DEEPGRAM_API_KEY, CARTESIA_API_KEY, CARTESIA_VOICE_ID and GEMINI_API_KEY or SARVAM_API_KEY")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	hc := &http.Client{Timeout: 30 * time.Second}
	speaker := &tts.Cartesia{Key: os.Getenv("CARTESIA_API_KEY"), Version: env("CARTESIA_VERSION", "2026-08-14"), Emotion: env("CARTESIA_EMOTION", "calm"), HTTP: hc}
	ear := &asr.Deepgram{Key: os.Getenv("DEEPGRAM_API_KEY")}
	var brain llm.Provider = &llm.Gemini{Key: os.Getenv("GEMINI_API_KEY"), ThinkingLevel: env("GEMINI_THINKING_LEVEL", "medium"), HTTP: hc}
	if *llmModel == "" {
		*llmModel = "gemini-3.1-flash-lite"
	}
	if *llmProvider == "sarvam" {
		brain = &llm.Sarvam{Key: os.Getenv("SARVAM_API_KEY"), ReasoningEffort: os.Getenv("SARVAM_REASONING_EFFORT"), HTTP: hc}
		if *llmModel == "gemini-3.1-flash-lite" {
			*llmModel = "sarvam-105b"
		}
	}
	if os.Getenv(map[bool]string{true: "SARVAM_API_KEY", false: "GEMINI_API_KEY"}[*llmProvider == "sarvam"]) == "" {
		fail("missing the API key for %s", *llmProvider)
	}

	// 1. Caller audio: 48 kHz from Cartesia, averaged down to the 16 kHz Deepgram expects.
	t := time.Now()
	var caller []int16
	if _, err := speaker.Synthesize(ctx, tts.Request{Text: *say, Language: *lang, Model: *ttsModel, Voice: voice}, func(f []int16) error {
		caller = append(caller, f...)
		return nil
	}); err != nil {
		fail("caller TTS: %v", err)
	}
	pcm16 := make([]byte, 0, len(caller)/3*2)
	for i := 0; i+2 < len(caller); i += 3 {
		s := (int32(caller[i]) + int32(caller[i+1]) + int32(caller[i+2])) / 3
		pcm16 = binary.LittleEndian.AppendUint16(pcm16, uint16(int16(s)))
	}
	fmt.Printf("1. caller audio   %-28s %5dms  %.1fs of speech\n", "cartesia/"+*ttsModel, time.Since(t).Milliseconds(), float64(len(caller))/48000)

	// 2. ASR: stream in real time (20 ms chunks), then finalize like the worker does.
	t = time.Now()
	asrLang := "multi" // as the worker: any language, no switch needed; Tamil listens in Tamil
	if *callLang == "ta-IN" || (*callLang == "" && *lang == "ta-IN") {
		asrLang = "ta"
	}
	st, err := ear.Open(ctx, asrLang, *asrModel)
	if err != nil {
		fail("deepgram open: %v", err)
	}
	go func() {
		for i := 0; i < len(pcm16); i += 640 {
			_ = st.Send(pcm16[i:min(i+640, len(pcm16))])
			time.Sleep(20 * time.Millisecond)
		}
		_ = st.Send(make([]byte, 16000)) // 500 ms of trailing silence
		_ = st.Finalize()
	}()
	var finals []string
	sent := time.Duration(len(pcm16)/32+500) * time.Millisecond
	deadline := time.After(sent + 5*time.Second)
recv:
	for {
		select {
		case r, ok := <-st.Results():
			if !ok {
				break recv
			}
			if r.Final && strings.TrimSpace(r.Text) != "" {
				finals = append(finals, strings.TrimSpace(r.Text))
				if time.Since(t) > sent {
					break recv
				}
			}
		case <-deadline:
			break recv
		}
	}
	billed, _ := st.Close()
	heard := strings.Join(finals, " ")
	fmt.Printf("2. transcript     %-28s %5dms  (%dms audio, ~%dms after speech end)  %q\n", "deepgram/"+*asrModel, time.Since(t).Milliseconds(), billed, time.Since(t).Milliseconds()-sent.Milliseconds(), heard)
	if heard == "" {
		fail("no transcript")
	}

	// 3. LLM with the production prompt and tool specs.
	t = time.Now()
	var first time.Duration
	var reply strings.Builder
	var calls []string
	usage, err := brain.Stream(ctx, llm.Request{Model: *llmModel, System: pipeline.SystemPrompt(cmp.Or(*callLang, *lang), time.Now()), Tools: tools.Specs, MaxOutputTokens: 300,
		Messages: []llm.Message{{Role: llm.User, Text: heard}}}, func(e llm.Event) error {
		if first == 0 {
			first = time.Since(t)
		}
		if e.ToolCall != nil {
			calls = append(calls, fmt.Sprintf("%s(%v) signature=%t", e.ToolCall.Name, e.ToolCall.Args, e.ToolCall.Signature != ""))
		}
		reply.WriteString(e.Text)
		return nil
	})
	if err != nil {
		fail("%s: %v", *llmProvider, err)
	}
	fmt.Printf("3. reply          %-28s %5dms  first token %dms, tokens in=%d out=%d (incl. thinking)\n", *llmProvider+"/"+*llmModel, time.Since(t).Milliseconds(), first.Milliseconds(), usage.InputTokens, usage.OutputTokens)
	if s := strings.TrimSpace(reply.String()); s != "" {
		fmt.Printf("                  text: %q\n", s)
	}
	for _, c := range calls {
		fmt.Printf("                  tool call (not executed): %s\n", c)
	}

	// 4. Speak the reply (or a fixed line when the model only called a tool).
	text := strings.TrimSpace(reply.String())
	if text == "" {
		text = "Let me check available doctors for you."
	}
	t = time.Now()
	var firstAudio time.Duration
	samples := 0
	if _, err := speaker.Synthesize(ctx, tts.Request{Text: text, Language: *lang, Model: *ttsModel, Voice: voice}, func(f []int16) error {
		if firstAudio == 0 {
			firstAudio = time.Since(t)
		}
		samples += len(f)
		return nil
	}); err != nil {
		fail("reply TTS: %v", err)
	}
	fmt.Printf("4. reply audio    %-28s %5dms  first audio %dms, %.1fs of speech\n", "cartesia/"+*ttsModel, time.Since(t).Milliseconds(), firstAudio.Milliseconds(), float64(samples)/48000)
	fmt.Println("OK: all providers answered")
}

func fail(f string, a ...any) {
	fmt.Fprintf(os.Stderr, "FAIL: "+f+"\n", a...)
	os.Exit(1)
}
