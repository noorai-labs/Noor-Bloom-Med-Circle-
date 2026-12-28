# Video consultation lifecycle

The server owns the appointment and the call record. LiveKit owns who is in the room. The app shows a state worked out from both, and never invents one.

```mermaid
stateDiagram-v2
    [*] --> Requested
    Requested --> Confirmed
    Confirmed --> WaitingRoom: opens the call page
    WaitingRoom --> Connecting: join window open, taps Join
    Connecting --> WaitingForOther: connected, alone
    WaitingForOther --> InConsultation: other person joins
    InConsultation --> Reconnecting: network drops
    Reconnecting --> InConsultation: network returns
    InConsultation --> OtherLeft: other person leaves or drops
    OtherLeft --> InConsultation: they rejoin
    InConsultation --> Left: leaves, may rejoin
    Reconnecting --> Left: could not reconnect, may rejoin
    Connecting --> Failed: could not connect, may retry
    Failed --> WaitingRoom
    Left --> WaitingRoom
    InConsultation --> Ended: doctor ends for everyone
    OtherLeft --> Ended: doctor ends for everyone
    Ended --> Completed: doctor saves notes and completes
    Requested --> Cancelled
    Confirmed --> Cancelled
    Confirmed --> Missed: window closes, never both present
    Missed --> Confirmed: new time agreed
    Ended --> Confirmed: doctor gives a new time, no notes saved
    Left --> Confirmed: doctor gives a new time, no notes saved
    Completed --> [*]
    Cancelled --> [*]
```

## Rules

- Stored visit statuses do not change: Requested, Confirmed, In Progress, Completed, Cancelled. Everything else is derived.
- A visit becomes In Progress when the server first sees both people in the room, not when one joins.
- Ending the call is not completing the visit. The doctor must still save notes first, as today.
- After the doctor ends the call, the patient cannot rejoin. The doctor can reopen it within the window by joining again.
- Until notes are saved, the assigned doctor can reschedule an In Progress online visit or start it now. It returns to Confirmed and its call history resets. The patient cannot move an In Progress visit.
- Leaving, a crash or a lost network never ends the call for the other person.
- Missed is derived: the window closed and `startedAt` is empty.
- Encryption is required. A call that cannot be encrypted closes. It never continues unencrypted.
- LiveKit only ever sees a role and an opaque ID, never a real name. The app adds names from the visit.

## Join window

`CALL_JOIN_EARLY_MINUTES` (default 10) and `CALL_JOIN_LATE_MINUTES` (default 60) are Worker variables. The server decides; the app only displays. A development environment can widen them.

"Start now" is a doctor action that moves their own confirmed visit to the current time. The normal window then applies. It is refused while the window is already open, because joining is enough and a waiting patient would be thrown out.

## While MedBloom is not on screen

| Where the call is | Microphone and sound | Camera |
|---|---|---|
| On screen | on | on |
| Android floating window | on | on |
| Out of sight: locked, window closed, or iOS in the background | on | paused, shown to the other person as off, and restored on return only if it was on |
| Android refused the call service, or an old app build | microphone paused, with a message on return | paused |

- `modules/call-background` holds an Android foreground service for as long as the call exists. It starts while the app is visible, after the microphone is allowed. Every exit goes through `close()` in `src/calls/session.ts`, which stops it.
- The notification says "Consultation in progress" and never names the other person. The lock screen says "Call in progress". Hang up means Leave, never "End for everyone".
- Swiping the app away leaves the call.
- The floating window is allowed only once connected, and never while a permission prompt may be open. If the call ends while it is open, its content is hidden first, so no other page can appear in it.
- Android stops JavaScript timers and React drawing for a paused activity, and a floating activity is always paused. The module keeps a headless task for the timers, so the access check and the end time still close the call, and resumes drawing for the window.
- A phone call mutes both directions until the sound comes back.
- iOS uses only the audio background mode. There is no CallKit, so a phone call can interrupt the consultation, and there is no floating window.
- Browsers keep the call running in another tab.
- A lost connection never closes a call by itself. LiveKit gives up after about a minute; the app then asks the server whether the call is still allowed, joins again with new credentials, checks encryption again, and repeats until the person leaves, the server refuses or the window ends. Coming back to the app tries at once.
- One 401 is not a refusal, because a token can get old on its way. Three in a row, each with a new token, end the call.
- The service also holds a Wi-Fi lock. Android 14 and later ignore it while the screen is off.
- If the phone itself closes the app during a call (Android 11 and later), the next join explains it and opens the app settings.

## Why a call closed

`leave` may carry `reason`, `<kind>.<code>` from the lists in `src/call-types.ts`, for example `left.swiped`. The server stores it in `security_audit` as `call.leave.left.swiped`. Anything else is stored as plain `call.leave`.

## Server contract

`GET /v1/calls/{visitId}/state?space=` is for the visit's patient and assigned doctor, whether or not they joined.

```ts
export type CallState = {
  serverNow: number;
  opensAt: number;   // ms
  startsAt: number;
  endsAt: number;
  visitStatus: "Requested" | "Confirmed" | "In Progress" | "Completed" | "Cancelled";
  phase: "early" | "open" | "ended" | "expired" | "closed"; // closed: cancelled, completed or not yet confirmed
  startedAt: number | null;  // both were first present
  endedAt: number | null;    // doctor ended it for everyone
  patient: Presence;
  doctor: Presence;
  canJoin: boolean;
  canEnd: boolean;           // assigned doctor, open call
  canStartNow: boolean;      // assigned doctor, phase early or expired, confirmed or in progress without notes
  blocked: string | null;    // plain reason when canJoin is false for another cause, such as verification
};
export type Presence = "absent" | "present" | "left"; // left: joined earlier, not in the room now
```

- `POST …/join` returns `CallCredentials` with `startedAt`. Retrying is safe and returns the same room and identity.
- `POST …/leave` is safe to repeat and only affects the caller.
- `POST …/end` is for the assigned doctor. It closes the room for everyone and is safe to repeat.
- `GET …/status` stays as the in-call check: `{ allowed, endsAt, startedAt }`. A refusal has a `reason`: `ended`, `expired`, `cancelled`, `completed`, `rescheduled` or `access`.
