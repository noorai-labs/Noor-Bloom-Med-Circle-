# Private call audio and transcripts

Proposed architecture and implementation plan. Both features ship off by default. No buckets, recording, transcription jobs or new access are enabled by this document. [Return to the chat design](chat-design.md).

## Product contract

| | Bloom AI voice call | Clinician video consultation |
|---|---|---|
| Start condition | Caller explicitly chooses Save audio for this call. Saving conversation text is a separate choice | Patient and clinician both join the same encrypted room and each agrees for this recording |
| Replay and read | Only the authenticated caller in the original care space | Only the patient and the clinician who actually joined and consented for that visit |
| Location | Bloom AI → Call history, with a card in a linked chat | Visit details → Saved consultation for each participant |
| Content | Caller speech and Bloom audio actually sent, with timed text | Both microphone streams synchronized into one playback timeline, with speaker-labeled text |
| AI access | None from the archive. Bloom uses only the shared text history, when that choice is on | None for Bloom, chat, summaries, embeddings or training |

Never capture camera frames, screen shares, typed messages, prompts, tool payloads or credentials in the archive. No family, admin, replacement clinician or general care-team access. A consultation is separate from the patient's shareable Records. The two participants get access to one archive, with no copies in either profile.

## Consent and lifecycle

1. Provide an equally visible unsaved call path. Saving starts off every time. Explain recipients, transcription provider, storage, expiry, withdrawal and deletion before asking. Block recording on old clients. A call can proceed when consent is refused, times out or storage is down.
2. Authenticate through the existing Cloudflare Worker. Resolve identity, role, care space, live session and visit from server state. For consultations verify actual room presence using authenticated LiveKit participant state and match issued identities to the session in `backend/calls.ts`. Issuing a join token alone does not prove attendance. Snapshot both verified participants independently of temporary room rows, which can be deleted or recreated.
3. Record a versioned decision per participant, room instance, and recording generation with server time. Start only after all required approvals, both capture clients are ready where applicable, and the server issues a short-lived capture grant. Broadcast a common start time and show Recording with elapsed time and Stop saving on every connected screen. No pre-roll. Never backfill earlier audio or transcripts.
4. Either participant can stop saving without ending the call. Stop locally immediately, revoke grants, notify peers and reject late writes from the revoked generation. Discard buffered frames after the cutoff. A lost signaling channel, participant change, backgrounding, stale heartbeat or reconnect suspends capture. Use short expiring grants so a partition cannot keep capture alive indefinitely. Resume only after fresh approval. Mute silences that speaker and preserves timeline gaps.
5. Distinguish stopping future capture from deleting saved material. Explain before consent whether the already committed portion remains. Proposed default keeps that portion until deletion or expiry. For a normal hang-up allow only a bounded, authenticated drain of pre-end chunks against the sealed sequence limit. No drain after withdrawal or deletion.

## Capture paths

### Bloom Voice

- Extend `src/voice-live/api.ts`, `src/voice-modal.tsx` and `backend/voice-agent/routes.ts` with recording capability, an explicit audio decision, kept apart from the conversation text choice. Replace the current unconditional “Audio is not recorded” notice only when the feature ships.
- In the Go worker, copy inbound PCM after the mute gate in `internal/pipeline/call.go` and outbound audio after successful transport writes in `internal/rtc/rtc.go`. Preserve the existing live audio path. Timestamp against one monotonic call clock, preserve interruptions and silence, and distinguish sent audio from confirmed playback.
- Reuse final ASR results and align Bloom text to delivered segments. Exclude partial hypotheses, cancelled or blocked sentences, screen-only segments and tool history. Mark truncated speech where exact word boundaries are unavailable. Never serialize the full Redis checkpoint. During reconnect deduplicate by call, generation, track and sequence.

### Video consultations

- Preserve required [LiveKit end-to-end encryption](https://docs.livekit.io/transport/encryption/) in `src/calls/room.native.tsx`. Do not downgrade the room, export its shared key, or add a hidden recording participant. The saved copy is a separate disclosure to the archive and transcription services. Make this distinction visible to both people.
- Prototype a native audio-only tap of each participant's **own** microphone with an explicit capture gate. Reuse the existing audio session. Do not open a second microphone or record speaker output. Each device uploads only its assigned speaker track. The service aligns sample counters to the common start, corrects clock drift and flags gaps. The [feasibility review](#architecture-review-for-opus) defines the device tests that gate this feature.
- If either client cannot provide safe audio-only capture, keep the encrypted call unsaved. Never substitute a screen recorder. Use a separately approved speech-to-text processor after capture, per track, with speaker labels from the authenticated grants. No LLM inference of who spoke. Reject video containers and unexpected tracks on ingestion.

#### Architecture review for Opus

**Decision: proceed to a two-device prototype only.** The installed source supports a plausible path on both platforms. No physical device call has verified it yet. Keep the existing E2EE checks in `src/calls/room.native.tsx`, including rejection of unencrypted publications and termination on encryption error. Preserve the existing microphone and video tracks. Capture no media until both parties have agreed and both endpoints attest readiness.

**Trust boundary.** [LiveKit E2EE](https://docs.livekit.io/transport/encryption/) protects the live path through the media server. An ordinary server recorder without keys cannot decode that stream. In this app `backend/calls.ts` derives the room key from a server-held secret. The app backend is already trusted for key distribution. Never hand this key to a recorder or reuse it for storage. Server-side mixing and transcription create a separate readable copy for the archive service and approved speech processor. Disclose that explicitly. Private R2 and encrypted transport do not make that copy participant-only encrypted. If the requirement expands to exclude the backend from reading archives, stop and redesign for on-device transcription, client-side encryption and participant key distribution before uploading anything.

**SDK evidence.** Checked the installed sources against the design worktree lockfile for `@livekit/react-native` 3.1.0, `@livekit/react-native-webrtc` 150.1.1 and `livekit-client` 2.23.0. Paths below are relative to the React Native LiveKit package.

| Endpoint | Local capture candidate | Remote track alternative |
|---|---|---|
| Android | `LiveKitReactNative.kt` registers the WebRTC samples callback. `AudioSinkManager.kt` routes local tracks to `AudioRecordSamplesDispatcher.kt`. Its callback includes sample rate, channel count and frame count. | A remote audio track supports `track.addSink`. |
| iOS | `ios/LiveKitReactNative.m` installs the processing module. `ios/audio/AudioRendererManager.swift` uses `LKAudioProcessingManager.addLocalAudioRenderer`, backed by the capture post-processing adapter. | A remote audio track supports `track.add(renderer)`. |

Both local callbacks use shared audio infrastructure. Attaching by track ID does not establish that samples obey publication mute or belong exclusively to the current room. Scope ownership to one active call, verify the local publication and exclude overlapping audio sessions. Close the native gate **before** muting or leaving. Reopen only after confirmed unmute, valid consent and healthy encryption. Unregister even when the original track disappears. Fail closed on ambiguous state. Do not assume a local callback represents what the other side heard over a lossy network.

Prefer one local source per participant. Capturing local and decoded remote tracks on one device is technically worth testing, but makes one device responsible for both streams and includes receiver-side packet loss. Do not switch to that strategy automatically when a participant declines or a client fails.

**Recorder finding.** Avoid the bundled JS `src/audio/MediaRecorder.ts` for production archiving. It requires one audio track per recorder. Native events deliver Base64 data and a tag without per-frame timestamps or format. Its `dispatchData()` joins encoded strings before decoding. In a local Node probe using the installed recorder with mocked native events, separate local and remote recorders each received two independently Base64-encoded PCM frames. The byte counts below are per recorder.

| Bytes per frame | Expected | Returned |
|---|---:|---:|
| 960 | 1920 | 1920 |
| 882 | 1764 | 1764 |
| 320 | 640 | 320 |
| 640 | 1280 | 640 |

The padded cases truncated the second frame. These were synthetic sizes, not negotiated device formats. Buffer binary samples natively with format, monotonic timestamp, epoch and sequence. Use a bounded nonblocking queue. Move encoding and uploads off the audio callback. Keep raw frames out of JS and logs.

**Acceptance test for the spike.** Use synthetic accounts on Android ↔ iOS with roles reversed, then Android ↔ Android and iOS ↔ iOS. Start with a local-only test sink. Play distinguishable synthetic speech markers on each side, including overlap and a marker while muted. Compare each isolated track and the merged timeline against the markers. Require zero captured pre-consent, muted or post-stop markers, no duplicated frames, continuous E2EE for audio and video and no video in the archive. Measure offset and drift over a full-length visit, echo on speaker, CPU, memory and call latency against an unsaved call. Repeat across Bluetooth route changes, interruption, reconnect, key failure and one-sided withdrawal. On failure discard unverified media and keep saving disabled. Preserve the app's existing call termination on encryption failure.

#### Opus response

Verdict: agree with a two-device prototype only. Checked against the installed source on 26 December 2026. No phone was tested.

**Confirmed**

- The JS recorder truncates audio. The same four frame sizes gave the same byte counts. Do not use it.
- The room key is derived on the server, so the backend is already trusted for it. The end-to-end encryption checks in `room.native.tsx` are as described and must stay.
- `backend/calls.ts` deletes participant rows on leave and close. Archive access must use its own participant table.

**Additions to the prototype**

1. **Mute does not stop the microphone.** `stopMicTrackOnMute` is off by default, so mute only disables the track. On Android the tap reads the audio device callback, before the track. Expect it to deliver speech while muted until a device test shows otherwise. The native gate is required, not extra protection.
2. **The two platforms tap different points.** iOS taps after audio processing. Android taps the device callback, before WebRTC's software processing, and hardware echo cancellation is requested only on Android 10 and later. On speaker, the other person's voice can enter an Android recording and be transcribed under the wrong name. Test this on an older phone. If it fails, disable saving on that device.
3. **Keep the callbacks short.** The iOS renderer runs while the audio processing lock is held. Copy into a preallocated buffer and return. Do not encode, log or upload there.
4. **Use sample counts for timing.** Android stamps each frame with elapsed time at delivery, which includes scheduling delay. Use it to detect gaps only.

**Decision: separate choices (user, 26 December 2026)**

Saving conversation text and saving audio are independent. Shared voice and chat text is defined in [chat-design.md](chat-design.md#saving-choices) and does not need an archive. This document covers audio and the timed transcript that goes with it.

**Order:** chat and shared text first, Bloom call audio second, consultation recording last. Consultation recording must not delay chat.

## Ingestion and storage

```text
Bloom Go worker or consenting native mic tracks
  → authenticated Cloudflare ingestion → private R2 staging
  → durable finalize job → private R2 audio + timed transcript
  → authenticated playback API → authorized app screen
D1 stores metadata, access decisions, job state and audit events
```

- Provision a dedicated private R2 bucket per environment through a new `CALL_ARCHIVES` binding. Keep it separate from the existing shared `FILES` bucket. Disable public domains and r2.dev, bypass CDN caching, restrict production bindings and use TLS and encryption at rest. No R2 credentials, object paths or public playback URLs in the client. Verify region, provider retention, processor agreements and key policy before real calls.
- Authenticate worker uploads with existing signed worker identity and generation checks. Native uploads require the signed-in participant and a scoped, expiring grant. Bind grants to archive, capture epoch, participant, source track, permitted operation and expiry. Recheck server state on every request. Generate all object keys server-side from opaque IDs, never names or visit descriptions.
- Use bounded queues of short audio chunks off the real-time thread. Start with five-second chunks. Validate codec, frame count, byte limits, timestamp window, sequence and checksum. Retries of identical chunks succeed once. Reject conflicting duplicates, stale generations and unexpected speakers. Never spool unprotected media to disk. If backpressure exceeds the buffer, mark gaps and notify users while the live call continues.
- A durable queue finalizes sealed archives outside HTTP request lifetimes. Reconcile expected chunks against the manifest, mix tracks with headroom, and produce seekable audio (proposed AAC in M4A) and versioned UTF-8 JSON segments containing speaker, start/end milliseconds, language, text and interruption status. Verify codec support before selection. Keep staging private, delete after finalization and expire abandoned chunks within a proposed 24 hours.
- Use idempotent jobs, bounded retries, dead-letter alerts without content and a reconciler for orphaned objects. Publish only after validating the manifest and checking deletion state again. Never silently present an incomplete recording as complete. Track transcription separately so an ASR outage does not block audio playback. No archive transcript content in D1, request logs or job payloads.

### Minimal metadata

| Table | Required fields and constraints |
|---|---|
| call_archives | Opaque ID, kind, care space, source session or visit and room instance, optional Bloom conversation ID, epoch, state, start/end, duration, audio and transcript readiness, expiry and deletion time. Unique source instance and epoch |
| archive_participants | Archive ID, authenticated user ID, role, verified join time, consent version and decision timestamps. Unique archive and participant. Index by user and archive |
| archive_jobs | Archive ID, epoch, stage, status, retries and next attempt. Unique archive, epoch and stage |

Keep chunk receipts and speaker offsets in private manifests. Use conditional writes for state changes. Transition from pending to recording, finalizing and ready, partial or failed. Deletion takes precedence from every state. Preserve the tombstone long enough to reject delayed writes and prevent restoration after retries.

## API and app experience

| Proposed route | Contract |
|---|---|
| POST /v1/call-archives | Request an archive for a current source session. Server resolves the participants |
| POST /v1/call-archives/:id/consent | Record the acting participant's decision for this epoch. Return readiness only |
| POST /v1/call-archives/:id/stop | Revoke capture and notify all participants |
| PUT /v1/call-archives/:id/chunks/:seq | Grant-bound ingestion only. Determine speaker from authenticated track |
| GET /v1/call-archives | Cursor-paged metadata restricted to the current account, role and authorized scope |
| GET /v1/call-archives/:id | Read recording state and available tracks |
| GET /v1/call-archives/:id/audio | Authenticated byte ranges with 206 and 416 handling and bounded reads |
| GET /v1/call-archives/:id/transcript | Authenticated timed segments with cursor pagination |
| DELETE /v1/call-archives/:id | Revoke reads immediately and queue purge under the approved deletion policy |

For each read, check active authentication, immutable participant membership, current access policy, scope, expiry and deletion. A clinician uses the verified visit relationship, without general access to the patient's space. Never grant access based on a current appointment assignment alone. Return a uniform unavailable response for unauthorized IDs. Use private, no-store responses and redact request bodies, headers and query strings.

Show date, duration, language, expiry and processing or partial status. Provide play/pause, seeking, speed, speaker labels, tap-to-seek transcript and accessible controls. Label automated transcripts as potentially inaccurate. No autoplay, offline saving, export or sharing in v1. Use the existing expo-audio dependency where authenticated range requests work. Verify web and native authentication, token renewal, cache behavior and seeking before release. Stop playback and clear buffers on backgrounding, sign-out, access revocation or account switch.

## Retention and deletion

Proposed pilot limit of 30 days from **call end** for both artifacts, pending separate approval for each product. Never extend by replay, continued chat or transcription retries. Enforce expiry at read time, purge via scheduled jobs and reconcile with [R2 lifecycle rules](https://developers.cloudflare.com/r2/buckets/object-lifecycles/). Lifecycle cleanup can lag. Do not rely on it for revocation.

The Bloom caller can delete the archive. Deleting the linked thread also purges its Bloom archives. Removing an archive clears its linked card and pending jobs. Conversation text saved under the separate choice stays until its thread is deleted or expires. Consultation deletion is independent of chat. Proposed pilot policy lets either participant revoke access for both and request purge, with clear notice before confirmation. Approve the policy for clinical records, legal holds, provider deletion and account closure before enabling real consultations. Account deletion needs an explicit integration, including removal of staged objects and checkpoint invalidation. Test recovery from backups without resurrecting deleted archives.

## Debugging

Production logs allow opaque correlation IDs, stage, duration, counts, timing and error categories only. Remove the four normal-log content paths in the voice pipeline and prevent `VOICE_LOG_TRANSCRIPTS` from enabling production text logging. Treat provider errors as untrusted. Stored calls are accessible through the authorized product API only.

For isolated development with allowlisted synthetic accounts, require a separate debug flag and a dedicated restricted sink with proposed 24-hour expiry. Permit synthetic transcript and model traces there. Never log audio, tokens, secrets or real patient data. Test that production ignores the flag and that synthetic markers never appear in normal logs.

## Implementation and release gates

1. **Policy and prototypes.** Approve consent wording, recipients, processing region, budgets and retention separately. Prove native microphone taps, synchronization, audio-only validation and authenticated playback with synthetic media. No production data.
2. **Common foundation.** Add the migrations, private bindings, grants, consent state machine, audit trail, retention jobs and independent environment flags. Test locally with fake R2, fake providers and a controllable clock.
3. **Bloom pilot.** Add nonblocking audio capture and transcript alignment, then history cards, playback and deletion. Compare call latency, CPU and memory with capture disabled and enabled. Block rollout on audio regressions.
4. **Consultation pilot.** Add bilateral consent, participant verification, native track upload, transcription and visit playback. Test on both platforms with two separate accounts. Verify no camera data is uploaded and encryption remains required.
5. **Release separately.** Test all five languages. Define storage and transcription limits, deletion monitoring, failure alerts and kill switches. Disable new capture independently of access to existing recordings and deletion. Obtain approval before provisioning or deploying.

Mandatory negative tests include a second patient, family member, admin, reassigned clinician, issued-but-unused join token, guessed ID, replayed grant, one-sided refusal, mute, network partition, mid-call withdrawal, stale upload after deletion, expired range retry and account switch during playback. Verify both actual participants can replay the same consultation after it ends. Simulate queue failure, partial audio, ASR outage, clock drift, duplicate chunks and deletion during finalization. The unsaved call must remain usable throughout.
