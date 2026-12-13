# Legacy: push-to-talk (retired 13 Dec 2026)

Bloom voice no longer uses push-to-talk. Live voice runs through `src/voice-live`
and the Go worker (`voice/`); when live voice is unavailable the app offers typed
text only. Nothing in the app imports these files. They are kept for reference.

| Was | Now |
|---|---|
| `src/deepgram-cartesia-adapter.ts` | `src/legacy/push-to-talk/deepgram-cartesia-adapter.ts` |
| Web Speech part of `src/voice-adapter.ts` | `src/legacy/push-to-talk/web-speech-adapter.ts` |
| `backend/voice.ts` (`/v1/voice/stt-token`, `/v1/voice/tts`, `/v1/voice/status`) | `backend/legacy/push-to-talk.ts`, not routed |
| Adapter tests in `scripts/voice-test.cjs` | `scripts/legacy/push-to-talk-test.cjs` (run by hand) |
| `scripts/voice-cloud-test.cjs` | `scripts/legacy/voice-cloud-test.cjs` (no longer passes: routes removed) |

Still in use: `src/voice-adapter.ts` (languages and intent matching) and
`src/voice-context-engine.ts`, which answer typed questions on the device.
