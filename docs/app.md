# Mobile app guide

Expo SDK 58, React Native 0.88, Expo Router and TypeScript. The same code runs on Android, iOS and a web preview.

## Two modes

`EXPO_PUBLIC_APP_MODE` picks the data source in `src/app/_layout.tsx`:

| Mode | Provider | Data |
|---|---|---|
| Demo (default) | `ClinicProvider` in `src/store.tsx` | Fictional data in AsyncStorage |
| `cloud` | `ClerkProvider` + `CloudClinicProvider` in `src/cloud-store.tsx` | Clerk sign-in and the Worker API |

**Approach:** both providers fill the same `ClinicContext`, so screens call `useClinic()` and work in either mode. Cloud-only features live under `cloud`, which is undefined in demo mode. Check it before use.

## Layout

| Path | Holds |
|---|---|
| `src/app/` | Routes and navigators only. Most files re-export a screen |
| `src/screens/` | Screen implementations. `health.tsx` holds records and medicines, `care.tsx` holds visits and booking |
| `src/components.tsx` | Shared UI: `Screen`, `Card`, `Button`, `Touch`, `Field`, `Confirm`, `theme`, `styles` |
| `src/components/` | Larger shared components |
| `src/clinic.ts` | Care rules: types, `Action`, `transition()`. No React, network or storage |
| `src/cloud-transition.ts` | Wraps `transition()` with IDs derived from the operation ID |
| `src/cloud-api.ts` | HTTP helpers and `CloudError` |
| `src/voice-live/`, `src/voice-modal.tsx` | Live voice client and its screen |
| `src/chat/` | Bloom AI chat client, history and consent |
| `src/calls/` | LiveKit doctor consultations, separate from Bloom voice |
| `src/family/` | Family access requests and policy |
| `src/legacy/` | Retired push-to-talk. Reference only, do not import |

`.native.ts(x)` files replace the plain file on phones, for example `src/calls/room.native.tsx` and `src/voice-live/media.native.ts`. Keep the exports of both in step.

## How a change is saved

1. A screen calls `dispatch(action)`.
2. `transition()` checks the role and rules and returns the next state, or throws a message for the user.
3. In cloud mode the result shows immediately, and the action joins a queue with a new operation ID.
4. The queue sends one action at a time to `POST /v1/actions` with the last known revision.
5. The Worker runs the same `cloudTransition()` and returns the saved snapshot, which replaces the local base.
6. On failure, queued changes are dropped, state is reloaded and the user is told.

**Approach:** the rules are shared so that the phone can respond at once, but the Worker's result always wins. Client checks are for convenience and are never the security boundary.

The app also reloads when it returns to the foreground and every 30 seconds while active. `generation` and `loadSequence` in `cloud-store.tsx` discard replies that arrive after a sign-out or a newer load. Keep those checks when adding async work.

## Online consultations

The server decides who can join and when. The contract is in [consultation-lifecycle.md](design/consultation-lifecycle.md).

| File in `src/screens/` | Holds |
|---|---|
| `consultation-status.ts` | The rules without React: the one label for a visit, when Join works, waiting room text, countdown, and where a finished call leads |
| `use-call-state.ts` | Asks the server about every 5 seconds while the visit page or waiting room is in front. Keeps the last answer so lists agree without asking |
| `consultation-call.tsx` | Waiting room, then the room from `src/calls/room` |
| `start-now.tsx` | The doctor's "Start now" |

- **Show a visit's status with `useVisitStatus()` or `consultationStatus()`**, never `visit.status`, so patient and doctor read the same words.
- Times are compared with the server's clock. Pass `state.joinWindow` to the helpers in `src/clinic.ts`.
- One join has one leave. Use `leaveCall()`, and do not leave when the call moved to another device (`exit.replaced`). Going to the background is not leaving.
- If the server cannot be asked, Join stays available and the server checks it.

## Missed online visits

`callMissed()` in `src/clinic.ts` says when a Confirmed online visit can no longer be joined, and `useCareClock()` rechecks it every minute and on return to the foreground. `src/screens/missed-consultation.tsx` then replaces Join on the call screen and the visit page.

- For a Confirmed visit, the call screen also shows a popup. Patients and family can ask the doctor for a new time (`requestReschedule`) or choose one. The doctor is sent to the time picker.
- "Request sent" appears only after the server has saved it.
- The doctor sees requests on their home page, in their appointments and on the visit. There is no push notification.
- A visit whose call took place is "Consultation ended" instead, and asks the doctor for notes.
- A missed visit leaves Upcoming. The patient finds it under All in the care calendar.

## Common changes

**Add a screen:** write it in `src/screens/`, then add a one-line route in `src/app/`.

**Add a care action:** add it to `Action` and `transition()` in `src/clinic.ts`, allow it in the `actions` set in `backend/worker.ts`, and cover it in `scripts/clinic-test.cjs` and `scripts/cloud-test.cjs`.

**Add a cloud-only call:** add it to `CloudControls` in `src/store.tsx`, implement it in `src/cloud-store.tsx`, and add the Worker route ([backend.md](backend.md)).

**Change shared UI:** edit the shared component, then check every screen that uses it. Respect `useReducedMotion()`, and give each `Touch` a `label` for screen readers.

## Voice in the app

`use-live-voice.ts` owns the session: start, reconnect within two minutes, mute, language and end. `live-call.ts` owns the WebRTC connection. Consent is requested for each new call. Going to the background ends the call. If live voice is unavailable, the app offers typed text, answered on the device by `voice-context-engine.ts`.

Before the first saved call, the caller chooses whether to save the conversation text. The choice is remembered per account, can be changed under Details, and can be turned off for the current call. Refusing never blocks a call.

## Bloom AI chat

| File in `src/chat/` | Holds |
|---|---|
| `session.ts` | Conversation logic without React: open, send, stop, retry, consent and history |
| `api.ts` | Requests and the streamed-reply parser |
| `consent.ts` | Remembered choices per account and notice version |
| `copy.ts` | Text in five languages |
| `icons.ts` | Icons for screen buttons and follow-up questions |
| `reply-bubble.tsx`, `reveal.ts` | Shows the waiting dots, then a streamed reply a few words at a time in the same bubble. Emergency replies and reduced motion show at once |
| `use-chat.ts` | `ChatProvider` holds one chat per account and care space for the chat tab and `/chat-history` |
| `days.ts` | Day labels and the Today, Yesterday and Earlier groups |
| `message-extras.tsx` | Buttons and booking card |

- History is its own screen, `src/screens/chat-history.tsx`. It acts on the live chat, so a reply keeps streaming while it is open.
- Opening the screen continues a conversation used in the last 30 minutes. Otherwise a new one starts with the first message.
- Emergency messages are answered on the phone and are not sent to the server.
- When chat is unavailable or the user declines the notice, `voice-context-engine.ts` answers on the phone. Demo mode always does this.
- Stop hides the rest of a reply. The server still finishes and saves it.

Server side: [chat/README.md](../chat/README.md).

## Dictation

The mic in the message box turns speech into text on the device, with [TinyASR](https://github.com/dkaraush/tinyasr). It is separate from the voice call, never sends by itself, and its audio never leaves the device.

| File | Holds |
|---|---|
| `src/dictation/packs.ts` | The 13 languages and their models, pinned by revision, size and SHA-256 |
| `src/dictation/dictation.ts` | The rules without React: download in the background, listen, stop |
| `src/dictation/engine.ts`, `engine.native.ts` | The web worker in `public/tinyasr/`, and the Android and iOS module in `modules/dictation/` |
| `src/dictation/use-dictation.ts`, `dictation-bar.tsx`, `listening-bar.tsx` | The hook, the bar above the message box, and the sound wave that replaces the box while it listens |

- Wait for `dictation.cancel()` before anything else uses the microphone.
- The speech libraries are not in the repository. `modules/dictation/fetch-tinyasr.sh` pins the source and the Rust version for both.
  - Android: `android/build-tinyasr.sh` runs in the APK workflow. EAS Android builds do not run it.
  - iOS: `ios/build-tinyasr.sh` runs on EAS through `eas-build-pre-install`. On a Mac, run it once before `npx expo run:ios`.
  - A build without the library still works, and says that dictation is unavailable.
- Urdu and other languages outside the chat's five can be dictated, but Bloom still answers in the chat language.

## Checks

```powershell
npm run lint
npm run typecheck
npm test
```

These do not cover the microphone, notifications, Google sign-in, file picking or the keyboard. Test those on a phone with a development build.
