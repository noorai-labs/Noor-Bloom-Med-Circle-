# Changes and approaches

What was built, why it works that way, and which files to read. Newest first. Pull request numbers refer to `noorai-labs/Noor-Bloom-Med-Circle-`.

## Fixes from the repo audit (January 2027)

- **Emergencies when the phone answers alone:** it now uses the server's word list, in 13 languages. `scripts/voice-test.cjs` fails if the two lists differ. The chat server also reads split vowel signs, as voice already did.
- **"Saved" is shown only after the server confirms** for care plans, doses, family access and new medicines. A care plan stays as a draft until then, in memory only, and is cleared on sign-out.
- **Reminder changes are refused while the server cannot be reached.** Before, the server's older copy replaced them.
- **An expired approval can be renewed** by its owner. Access stays blocked until a reviewer approves it. The review list has "Load more".
- **A deleted file is marked in the same save,** so the nightly cleanup retries it. Files left behind before this fix are not found by it.
- **A bad second offer no longer keeps a voice seat.**
- **One voice call and 20 chat messages a minute per person.** A new call replaces that person's own call that has not connected. Ship the app before the Cloudflare Worker, so the phone recognises emergencies before the message limit applies.

**Modified:** `src/emergency-words.ts`, `src/note-draft.ts`, `src/medicine-reminders.tsx`, `src/screens/`, `backend/verification.ts`, `backend/worker.ts`, `backend/attachments.ts`, `backend/voice-agent/`, `chat/api/`, `chat/worker/internal/safety/`, `voice/worker/internal/rtc/`.

## Dictation in the Bloom AI chat (January 2027)

**Approach:** the mic and the voice call are two controls. The mic writes what is said into the message box; the sound-wave button opens the call.

- **Speech is recognised on the device** with TinyASR, in 13 languages including Urdu. Audio is not sent, saved or logged.
- **Every dictation language downloads once in the background** when Bloom AI opens, about 180 MB in five files, on any network and without asking. The language in use comes first. Changing the language then needs no wait. Files are pinned by hash, and a download resumes.
- **The official source is built in CI** from a pinned commit. The npm wrapper was rejected because an unknown publisher ships ready-made binaries in it.
- **Dictation and a call never run together.** The call waits until the microphone is released.
- The iOS module is written but has never been compiled. The speech library for it is built on EAS or a Mac.

**Modified:** `src/dictation/`, `public/tinyasr/`, `modules/dictation/`, `src/screens/assistant.tsx`, `src/chat/copy.ts`, `.github/workflows/android-apk.yml`.

## Consultations in the background (December 2026)

**Approach:** a consultation goes on like a phone call when the app is not on screen, and never runs without a visible sign.

- Android uses a foreground service with a call notification, and a floating window for the other person's video. iOS keeps the sound only.
- The camera is on only where its owner can see the call. Otherwise it is paused and the other person sees it as off.
- Google Play needs a declaration for the microphone and camera foreground services before release.
- A call that loses its connection keeps joining again until its window ends, instead of closing. One rejected sign-in token no longer closes it.
- The audit log names why each call was left.
- The rules are in [consultation-lifecycle.md](design/consultation-lifecycle.md).

**Modified:** `backend/calls.ts`, `src/cloud-calls.ts`, `modules/call-background/`, `src/calls/`, `app.json`.

## Waiting room and one consultation status (December 2026)

**Approach:** the app shows what the server says about a call, in the same words for patient and doctor.

- **The waiting room replaces the two Join buttons that were always active.** It counts down, says whether the other person is there, and enables Join by itself. A wrong phone clock no longer matters.
- **Leaving or losing the connection returns to the waiting room** with Rejoin. When the doctor ends the call, the patient goes to the visit and the doctor to the notes.
- **Every page and card uses one label**, such as "Join from 2:30 PM", "Join now" or "Consultation ended". The doctor's home page lists visits that still need notes.
- **"Start now"** reports success only after the server has saved it. The patient is not phoned or texted.
- **Leave is sent once for each join**, and a quick rejoin waits for it. Before, opening and closing the page also sent it.

**Modified:** `src/screens/consultation-call.tsx`, `src/screens/consultation-status.ts`, `src/screens/use-call-state.ts`, `src/screens/start-now.tsx`, `src/screens/care.tsx`, `src/screens/doctor.tsx`, `src/screens/home.tsx`, `src/screens/care-list-card.tsx`.

## Consultation lifecycle on the server (December 2026)

**Approach:** the server works out one call state from the visit, its own call record and LiveKit, and both people read the same answer. The contract is in [consultation-lifecycle.md](design/consultation-lifecycle.md).

- **A visit becomes In Progress when both people are first in the room**, not when one joins. If they never meet it stays Confirmed and can be moved.
- **The doctor ends a call for everyone**, and can reopen it within the window. Leaving never ends it for the other person. Notes are still needed to complete the visit.
- **A call of a few seconds is not final.** Until notes are saved, the assigned doctor can reschedule an In Progress online visit, which returns it to Confirmed.
- **"Start now"** moves an online visit to the current minute, unless its window is already open. It ignores working hours, but refuses when another active visit of that doctor starts within 30 minutes.
- **Joining again is safe.** A quick retry returns the same room and identity. More than 20 joins a minute are refused.
- **Refusals carry a `reason`**, so the app does not have to read the wording.

**Release order:** apply migration `0019` first, then the Worker, then the app. The previous Worker runs on the new schema.

**Modified:** `backend/calls.ts`, `backend/worker.ts`, `src/call-window.ts`, `src/call-state.ts`, `src/clinic.ts`, `src/cloud-store.tsx`.

## Missed online consultations (December 2026)

**Approach:** once a call can no longer be joined, the app says so and offers a next step instead of a Join button that fails.

- **A popup appears on the call screen**, also when the screen was simply left open. It never covers a live call.
- **The patient or family asks for a new time with one tap.** It is a fixed request saved on the visit, not a chat message, so it cannot be sent twice.
- **The assigned doctor can now reschedule their own visits.** Before, only the patient side could.
- **Requests from other patients show on the doctor's home page.** Doctors open one care space at a time and would otherwise miss them. No push notification or SMS is sent.

**Modified:** `src/clinic.ts`, `src/screens/missed-consultation.tsx`, `src/screens/consultation-call.tsx`, `src/screens/care.tsx`, `src/screens/doctor.tsx`, `backend/worker.ts`.

## Medicine schedules, visit notes and joining (December 2026)

**Approach:** a schedule the app does not support never becomes a supported one.

- **Unknown frequencies have no doses or alerts.** `knownFrequency()` in `src/clinic.ts` accepts only wording with one clear meaning, on the phone and the server. Other schedules are saved as written, without times.
- **Nurses can read back their own visit notes** without access to the patient's records. Notes are typed locally and saved on blur, on leaving, or before completing the visit.
- **A visit stays in Upcoming for 60 minutes after its start**, the same as the call window, or for the rest of the day while In Progress. Visit times are always India time.

**Modified:** `src/clinic.ts`, `src/note-draft.ts`, `src/components/frequency-picker.tsx`, `src/screens/`, `backend/worker.ts`, `chat/api/tools.ts`.

## Account deletion, emergency call and family linking (December 2026)

**Approach:** a patient can delete their own account. The server closes the account first, then deletes files, then rows. Every step can be repeated, so a failure is finished by a retry or by the nightly job.

- `account_deletions` keeps the deleted id. It refuses later requests, so the same id cannot get data back.
- Doctors, nurses, reviewers and admins are refused, because they hold other people's care. So is a patient with an open call or a visit in progress.
- Upcoming visits are cancelled and their slots freed. The doctor's dashboard keeps a cancelled entry without patient details.
- The Worker has no Clerk secret key, so the app removes the sign-in with `user.delete()` after the server has finished. This needs self-deletion enabled in the Clerk dashboard.
- The emergency page opens for everyone and calls 112. MedBloom does not contact anyone itself.
- Family linking has no server part, so cloud mode hides it. The patient's consent switch still works.

**Modified:** `backend/account.ts`, `backend/worker.ts`, `src/screens/delete-account.tsx`, `src/screens/account.tsx`, `src/family/family-api.ts`.

## Bloom chat and shared history (December 2026, on dev only)

**Approach:** Cloudflare keeps the conversation and decides what may be read or booked. A separate Go worker writes the reply and holds no data, so more workers can be added at any time.

- **One reply at a time.** A lock with an expiry covers each conversation. Retrying a message returns the saved reply, and a reply is saved even if the app closes.
- **The model never books.** It can only show an offer. The user taps Confirm, and the booking goes through `/v1/actions`.
- **Care data comes from tools.** Bloom reads only what a question needs, using the access that user already has. A dose is shown only exactly as saved.
- **Sarvam answers first, Gemini is the backup.** The backup takes over between the steps of a reply, but never in the middle of a sentence already shown.
- **Code enforces what the prompt could not.** In real chats the model copied the language and facts of its old answers, spoke of booking cards it never showed, and named wrong weekdays. The worker now leaves old answers out of the model's history, forces the missing lookup or card, corrects weekdays itself, and drops screen buttons repeated from an earlier request.
- **All open times are listed.** Chat and voice used to see only the first free time of each day, so they called later times unavailable. Voice also keeps the latest list for the whole call, because the model used to lose it after one reply.
- **Chat history is its own screen** (`/chat-history`). `ChatProvider` shares one live chat between it and the chat tab, so replies keep streaming.
- **Voice shares the history by choice.** Callers are asked separately about saving text. Audio is never saved.
- **Voice logs no longer hold conversation text.** Five places wrote it to the normal log.
- **Bloom's voice is picked on a full screen**, opened from the chat menu. Swiping only previews, and the choice is saved per language on this device only when confirmed. Another language keeps the voice being listened to, or a similar one where it does not exist. It lives inside the menu's Modal, because iOS cannot open one Modal while another closes.
- **Voice reconnects keep working when Redis loses the checkpoint.** The checkpoint number restarted at 1, which the backend treats as a lost call.
- **Bookable days now follow India time** in voice and chat.

**Modified:** `chat/`, `src/chat/`, `src/screens/assistant.tsx`, `src/voice-modal.tsx`, `src/voice-live/`, `backend/worker.ts`, `backend/voice-agent/`, `voice/worker/internal/pipeline/`.

## Record summaries and doctor matching (December 2026, #63 and follow-up)

**Approach:** checking an upload and summarizing it are separate jobs. The upload waits only for the check that the file is a medical record. The summary is written in the background, so a slow or failed summary never rejects a file.

- A second model call checks every summary against the document. Unverified summaries are not stored.
- A doctor is suggested only when the document contains a clear referral naming a specialty. Up to three verified doctors with open schedules are shown.
- The summary sits beside the file in R2, separately for each user. After saving it, the Worker checks that the file still exists, so deleting a record during a scan leaves no summary behind.
- If no summary exists, the patient can generate one after giving consent.
- Records with no known author can be corrected more than once and can be summarized. A record with a known author can still be corrected only by that person.

**Modified:** `backend/prescription.ts`, `backend/worker.ts`, `src/screens/health.tsx`, `src/cloud-store.tsx`, `scripts/doctor-match-test.cjs`.

## Medicines and calendar (December 2026, #62)

**Approach:** each scheduled dose is tracked by itself, while medicines due at the same time share one notification. Older medicine records still work, and as-needed medicines have no recurring alerts.

- Appointments export as an ICS file. Google Calendar is optional and needs its own OAuth setup.

**Modified:** `src/clinic.ts`, `src/reminder-plan.ts`, `backend/reminders.ts`, `src/appointment-calendar.ts`, `src/components/google-calendar.tsx`.

## Live voice (December 2026, #48, #50 to #54, #56, #63)

**Approach:** the Cloudflare Worker controls who may call and what may be booked. A Go worker carries the audio and talks to the speech and language providers. LiveKit is used only for doctor consultations.

- **Push-to-talk was retired.** Typed text is the only fallback. The old code is in `src/legacy/` and `backend/legacy/`.
- **Providers are configuration.** Routes and prices are versioned in the database, so changing provider needs no app release. A failing provider is skipped until it recovers.
- **Sarvam speech recognition uses the realtime connection.** It sends text while the caller is still speaking, so Bloom can be interrupted without a pause. Saved routes that name `saaras:v3` still work. Deploy the workers and add a price for `saaras:v4` before publishing a route that uses it.
- **Bookings need a clear yes.** Bloom reads out the doctor and slot first. The booking goes through the normal `/v1/actions` route, so app and voice follow the same rules.
- **Five languages:** English, Hindi, Telugu, Kannada and Tamil. An explicit choice by the caller overrides automatic detection.
- **No silent calls.** Bloom asks again when speech was not understood, checks whether the caller is still there, then says goodbye.
- **Dev spend caps** are ₹1,00,000 per call and per day for testing. Set real limits before launch.

**Modified:** `voice/`, `backend/voice-agent/`, `src/voice-live/`, `src/voice-modal.tsx`. Details: [voice/README.md](../voice/README.md).

## Medical record protection (December 2026, #43)

**Approach:** files are checked before they are stored, and nothing from a scan is saved until the patient confirms it. Records screens block screenshots on phones.

**Modified:** `backend/prescription.ts`, `backend/worker.ts`, `src/screens/health.tsx`, `src/screens/record-list.tsx`.

## Doctor onboarding and workspaces (November to December 2026, #11, #14, #15, #33, #34)

**Approach:** people review each professional's evidence, and approval expires. Joining an organization is a request that its admin reviews. It gives no access to patient records while pending, and record sharing remains the patient's decision.

**Modified:** `backend/verification.ts`, `backend/workspaces.ts`, `backend/providers.ts`, `backend/availability.ts`, `src/screens/doctor-entry.tsx`, `src/screens/verification.tsx`.

## Automatic dev deployment (November 2026, #18, #19)

**Approach:** only a merged pull request deploys. CI validates the exact commit, applies D1 migrations, deploys the dev Worker and runs a smoke test. The PostgreSQL baseline is locked by checksum.

**Fixed:** #62 removed comments from `backend/postgres/schema.sql`, which changed its checksum, so the PostgreSQL job on `dev` failed. The original file is restored. The app uses D1 and was not affected.

**Modified:** `.github/workflows/dev-worker-deploy.yml`, `.github/workflows/postgres-validation.yml`, `backend/postgres/apply.sql`.
