# Provider routing and pricing configuration

Both are published by an operator (`VOICE_OPERATOR_USER_IDS`) through the API and stored in D1. Nothing here is a secret: provider keys live only in the worker's environment.

## Route config: `POST /v1/voice/config`

```json
{
  "config": {
    "routes": {
      "en-IN": {
        "asr": [{ "provider": "deepgram", "model": "nova-3", "maxConcurrent": 20 },
                { "provider": "azure", "model": "default", "enabled": false }],
        "llm": [{ "provider": "gemini_flash", "model": "gemini-3.1-flash-lite", "maxConcurrent": 20 },
                { "provider": "openai", "model": "gpt-4o-mini", "enabled": false }],
        "tts": [{ "provider": "cartesia", "model": "sonic-3.6", "voice": "<cartesia-voice-id>", "maxConcurrent": 20 },
                { "provider": "elevenlabs", "model": "default", "voice": "x", "enabled": false }]
      },
      "hi-IN": {
        "asr": [{ "provider": "deepgram", "model": "nova-3", "maxConcurrent": 20 },
                { "provider": "sarvam", "model": "default", "enabled": false }],
        "llm": [{ "provider": "gemini_flash", "model": "gemini-3.1-flash-lite" },
                { "provider": "openai", "model": "gpt-4o-mini", "enabled": false }],
        "tts": [{ "provider": "cartesia", "model": "sonic-3.6", "voice": "<cartesia-hindi-voice-id>" },
                { "provider": "sarvam", "model": "default", "voice": "x", "enabled": false }]
      }
    },
    "policy": {
      "asr": { "timeoutMs": 1500, "maxRetries": 1, "breakerFailures": 3, "breakerCooldownMs": 15000 },
      "llm": { "timeoutMs": 1500, "maxRetries": 1, "breakerFailures": 3, "breakerCooldownMs": 15000 },
      "tts": { "timeoutMs": 1000, "maxRetries": 1, "breakerFailures": 3, "breakerCooldownMs": 15000 }
    }
  }
}
```

Rules (enforced by `backend/voice-agent/policy.ts` and again by `voice/worker/internal/router`):
- Accepted languages: `en-IN`, `hi-IN`, `te-IN`, `kn-IN` and `ta-IN` (`LAUNCH_LANGUAGES` in `backend/voice-agent/policy.ts`).
- Each list has 1 to 5 entries in priority order, with at least one enabled.
- Only providers with an adapter may be enabled: `deepgram`, `gemini_flash` and `cartesia` (plus `mock` when `VOICE_ALLOW_MOCK_PROVIDERS=true`). `azure`, `sarvam`, `openai` and `elevenlabs` may be listed disabled as placeholders, and are rejected if enabled.
- An enabled real TTS entry needs an approved `voice`.
- `policy.<stage>`:
  - `timeoutMs` (100–60000) is the time to the first result: stream open, first token or first audio.
  - `maxRetries` (0–5) is the total number of extra attempts, including attempts after a provider switch.
  - `breakerFailures` is the number of consecutive failures that opens the circuit.
  - `breakerCooldownMs` is the time before a synthetic half-open probe. Two good probes close the circuit.
- Sessions pin the version that was active when they were admitted. Workers apply new versions only to new sessions, which are the safe boundary.
- Rollback: `POST /v1/voice/config/rollback { "version": N }`. This republishes N as a new version after revalidating it, so a provider disabled since then stays disabled.

The first enabled provider per stage is recorded on the session for per-provider quotas (`VOICE_PROVIDER_CAPS`).

Model and voice names above are examples. Confirm them with each vendor (language quality, Indian region processing, retention terms) before publishing.

## Rate cards: `POST /v1/voice/rate-cards`

```json
{
  "priceVersion": 1,
  "effectiveFromMs": 1767225600000,
  "cards": [
    { "provider": "deepgram",     "stage": "asr",        "model": "nova-3",           "unitBlock": 1000,    "priceMicros": 0, "minimumUnits": 0, "currency": "INR" },
    { "provider": "gemini_flash", "stage": "llm_input",  "model": "gemini-3.1-flash-lite", "unitBlock": 1000000, "priceMicros": 0, "currency": "INR" },
    { "provider": "gemini_flash", "stage": "llm_output", "model": "gemini-3.1-flash-lite", "unitBlock": 1000000, "priceMicros": 0, "currency": "INR" },
    { "provider": "cartesia",     "stage": "tts",        "model": "sonic-3.6",        "unitBlock": 1000,    "priceMicros": 0, "currency": "INR" }
  ]
}
```

Prices are placeholders (0). Fill them from your contracts.
- **Units:** `asr` is audio milliseconds, `llm_*` are tokens and `tts` is characters. `priceMicros` is the price per `unitBlock` units, in micro-units of `VOICE_CURRENCY` (1 INR = 1,000,000).
- **Cost of one attempt:** `ceil(max(units, minimumUnits) / unitBlock) * priceMicros`, applied once per attempt (`priceMicros` in `policy.ts`).
- **Immutability:** cards cannot change once published. A price change is a new `priceVersion` with a later `effectiveFromMs`. Sessions keep the price version they started with.
- **Missing card:** a stage without a card for the session's price version stops paid work (HTTP 402 `reason: pricing`), and the app falls back to text.
- **Currency:** every card must use `VOICE_CURRENCY`. Currencies are never mixed.

## Budgets
- `VOICE_SESSION_BUDGET_MICROS` is the cap per conversation. It is kept across resumes (same row).
- `VOICE_DAILY_BUDGET_MICROS` is the cap per day in `VOICE_TIME_ZONE`, across all sessions.
- A reservation is admitted only if `settled + reserved + estimate <= cap` for both caps. For example, with cap 100, 72 settled and 20 reserved, a 9-unit request is declined and an 8-unit request fits. This is tested in `scripts/voice-agent-test.cjs`.
- 0 means no paid work. That is the safe default until budgets are approved.
