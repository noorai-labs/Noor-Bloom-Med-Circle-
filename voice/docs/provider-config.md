# Provider routing and pricing configuration

Both are published by an operator (`VOICE_OPERATOR_USER_IDS`) through the API and stored in D1. Nothing here is a secret: provider keys live only in the worker's environment.

## Route config: `POST /v1/voice/config`

```json
{
  "config": {
    "asrRoutes": {
      "default": [
        { "provider": "sarvam", "model": "saaras:v4" },
        { "provider": "deepgram", "model": "nova-3" }
      ]
    },
    "routes": {
      "en-IN": {
        "llm": [{ "provider": "gemini_flash", "model": "gemini-3.1-flash-lite", "maxConcurrent": 20 },
                { "provider": "openai", "model": "gpt-4o-mini", "enabled": false }],
        "tts": [{ "provider": "sarvam", "model": "bulbul:v4-flash", "voice": "simran_en_customer" }]
      },
      "hi-IN": {
        "llm": [{ "provider": "gemini_flash", "model": "gemini-3.1-flash-lite" },
                { "provider": "openai", "model": "gpt-4o-mini", "enabled": false }],
        "tts": [{ "provider": "deepgram", "model": "flux", "voice": "flux-shreya-hi" },
                { "provider": "sarvam", "model": "bulbul:v4-flash", "voice": "aparna_hi_customer" }]
      },
      "te-IN": {
        "llm": [{ "provider": "gemini_flash", "model": "gemini-3.1-flash-lite" }],
        "tts": [{ "provider": "sarvam", "model": "bulbul:v4-flash", "voice": "kavitha_te_conversation" }]
      },
      "kn-IN": {
        "llm": [{ "provider": "gemini_flash", "model": "gemini-3.1-flash-lite" }],
        "tts": [{ "provider": "sarvam", "model": "bulbul:v4-flash", "voice": "chaitra_kn_conversation" }]
      },
      "ta-IN": {
        "llm": [{ "provider": "gemini_flash", "model": "gemini-3.1-flash-lite" }],
        "tts": [{ "provider": "sarvam", "model": "bulbul:v4-flash", "voice": "simran_en_conversation" }]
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
- ASR resolves in order from an inline `asr` list or the matching `asrRoutes` language key, then `asrRoutes.default`, then Sarvam `saaras:v4` alone. The worker uses automatic input language detection with Sarvam. The API stores the resolved list in the published configuration for disclosure, pricing and worker routing.
- Each supplied list has 1 to 5 entries in priority order, with at least one enabled.
- Use `asrRoutes.default` for shared recognizers and optional language keys such as `asrRoutes.te-IN` for a different ordered list. Omit all inline ASR lists when using this format. Only enable processors approved for that language. A new version applies to new calls.
- Deepgram supports ASR and Flux TTS, Gemini Flash provides the language model, Cartesia provides TTS and Sarvam supports all three stages. Mock routes require `VOICE_ALLOW_MOCK_PROVIDERS=true`. Azure, OpenAI and ElevenLabs must remain disabled.
- Configure `DEEPGRAM_API_KEY` only on workers. Deepgram Flux uses `wss://api.deepgram.com/v2/speak` with a language-specific voice and 48 kHz PCM. Hindi defaults to `flux-shreya-hi` with expressivity 0 if TTS is omitted. Kannada, Tamil and Telugu are early access. Check numbers, dates and abbreviations in spoken output before rollout.
- An enabled real TTS entry needs an approved `voice`.
- Omit `tts` to use the primary TTS entry shown above. To include the Sarvam Hindi fallback, supply the full Hindi list explicitly. Enabled Sarvam TTS entries require `bulbul:v4-flash` and a lowercase persona ID. The API checks the ID format. Confirm catalog membership when selecting another persona. [Sarvam Bulbul v4 Flash voice catalog](https://docs.sarvam.ai/api/api-guides-tutorials/text-to-speech/voices#all-v4-flash-voices)
- `policy.<stage>`:
  - `timeoutMs` (100–60000) is the time to the first result: stream open, first token or first audio.
  - `maxRetries` (0–5) is the total number of extra attempts, including attempts after a provider switch.
  - `breakerFailures` is the number of consecutive failures that opens the circuit.
  - `breakerCooldownMs` is the time before a synthetic half-open probe. Two good probes close the circuit.
- Sessions pin the version that was active when they were admitted. Workers apply new versions only to new sessions, which are the safe boundary.
- Rollback: `POST /v1/voice/config/rollback { "version": N }`. This republishes N as a new version after revalidating it, so a provider disabled since then stays disabled.

The first enabled provider per stage is recorded on the session for per-provider quotas (`VOICE_PROVIDER_CAPS`).

### Migrate Sarvam ASR to Saaras v4

The worker uses Sarvam's realtime endpoint, which accepts `saaras:v4` and the legacy `saaras:v3-realtime`. Published routes that name `saaras:v3` keep working: the worker sends `saaras:v3-realtime`, while reservations and usage keep the configured name `saaras:v3` and its rate card.

Before publishing a route on `saaras:v4`, or one that omits its ASR list and so takes that default:

1. Deploy the updated workers everywhere. Older workers use the previous endpoint.
2. Publish a rate card for `sarvam` / `asr` / `saaras:v4` and wait until it is effective. Cards are matched on the exact model name within the session's single price version, so the new `priceVersion` must repeat every other card still in use, including `saaras:v3` for sessions on the old route. Without the card, reservations fail with HTTP 402 `reason: pricing`.
3. Publish the route. It applies to new sessions.

### Migrate Sarvam TTS from Bulbul v3

For every enabled Sarvam TTS entry, change `model` from `bulbul:v3` to `bulbul:v4-flash` and replace the short v3 `voice` name with an exact, lowercase v4 Flash persona ID. For example, change `simran` to `simran_en_conversation` for the conversational persona. Both fields must change together. The API rejects enabled v3 TTS entries during publication and rollback validation. [Sarvam speaker guide](https://docs.sarvam.ai/api/api-guides-tutorials/text-to-speech/how-to/change-the-speaker-voice)

Keep the ASR and LLM configuration. Before publishing the new route version, confirm that the applicable rate card covers Sarvam `tts` for `bulbul:v4-flash` in characters. The new route version applies to new sessions.

### Use one Simran persona across all five locales

Replace only the `tts` list under each matching `config.routes` locale with the list below, then publish the full configuration. This explicitly selects Sarvam for Hindi as well. Omitting Hindi's `tts` list still selects Deepgram `flux-shreya-hi`.

```json
{
  "en-IN": { "tts": [{ "provider": "sarvam", "model": "bulbul:v4-flash", "voice": "simran_en_conversation" }] },
  "hi-IN": { "tts": [{ "provider": "sarvam", "model": "bulbul:v4-flash", "voice": "simran_en_conversation" }] },
  "te-IN": { "tts": [{ "provider": "sarvam", "model": "bulbul:v4-flash", "voice": "simran_en_conversation" }] },
  "kn-IN": { "tts": [{ "provider": "sarvam", "model": "bulbul:v4-flash", "voice": "simran_en_conversation" }] },
  "ta-IN": { "tts": [{ "provider": "sarvam", "model": "bulbul:v4-flash", "voice": "simran_en_conversation" }] }
}
```

The worker sends each reply's locale as Sarvam's `language_code`. The `en` tag in the persona ID identifies its original language, and Sarvam supports using the same persona with all five locale codes. The Tamil default already uses this persona. For a dedicated Tamil alternate, the catalog lists `gokul_ta_narration`. [Sarvam language support](https://docs.sarvam.ai/api/api-guides-tutorials/text-to-speech/how-to/set-the-language) · [Voice catalog](https://docs.sarvam.ai/api/api-guides-tutorials/text-to-speech/voices#all-v4-flash-voices)

### Alternate Deepgram Flux voices

Use these voice IDs with `provider` set to `deepgram` and `model` set to `flux` when configuring an explicit TTS list.

| Language | Voice |
| --- | --- |
| `en-IN` | `flux-priya-en` |
| `hi-IN` | `flux-shreya-hi` |
| `te-IN` | `flux-sravani-te` |
| `kn-IN` | `flux-manjunath-kn` |
| `ta-IN` | `flux-kavya-ta` |

### Telugu and Sarvam

Before enabling these routes, deploy the updated API and workers, provide `SARVAM_API_KEY` on each worker, and review the consent disclosure, provider caps and rate cards for each stage. ASR uses audio milliseconds and TTS uses characters. An existing Sarvam language model rate does not cover either speech stage.

For a configuration that uses inline ASR lists, add this `te-IN` route alongside the existing languages. With `asrRoutes`, omit the inline `asr` field so Telugu inherits the shared list or uses its language override.

```json
{
  "asr": [{ "provider": "sarvam", "model": "saaras:v4" }],
  "llm": [{ "provider": "gemini_flash", "model": "gemini-3.1-flash-lite" }],
  "tts": [{ "provider": "sarvam", "model": "bulbul:v4-flash", "voice": "kavitha_te_conversation" }]
}
```

For an ASR-only migration, keep the existing LLM and supported TTS lists. Remove the inline ASR fields to use the Sarvam-only default, or configure the shared list shown above if Deepgram is approved as a fallback. Publish a new route version including every supported reply language. Check that the configuration lists Sarvam first under the ASR processors for each language. Start a fresh call in English, request “Talk in Telugu”, then check the next reply and reconnect behavior.

Model and voice names above are examples. Confirm them with each vendor (language quality, Indian region processing, retention terms) before publishing.

## Rate cards: `POST /v1/voice/rate-cards`

```json
{
  "priceVersion": 1,
  "effectiveFromMs": 1767225600000,
  "cards": [
    { "provider": "sarvam",       "stage": "asr",        "model": "saaras:v4",        "unitBlock": 1000,    "priceMicros": 0, "minimumUnits": 0, "currency": "INR" },
    { "provider": "sarvam",       "stage": "tts",        "model": "bulbul:v4-flash",  "unitBlock": 1000,    "priceMicros": 0, "minimumUnits": 0, "currency": "INR" },
    { "provider": "deepgram",     "stage": "tts",        "model": "flux",             "unitBlock": 1000,    "priceMicros": 0, "minimumUnits": 0, "currency": "INR" },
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
