This is an Expo/React Native mobile application. Prioritize mobile-first patterns, performance, and cross-platform compatibility.

## Expo has changed — do not trust your training data

Expo ships breaking changes every SDK release. APIs you remember are likely renamed, moved, or removed. Before writing any code that touches an Expo, EAS, or React Native API:

1. Read the major version of the `expo` package in `package.json`.
2. Fetch the matching versioned docs: `https://docs.expo.dev/versions/v<major>.0.0/`
3. For anything else, fetch https://docs.expo.dev/llms.txt — an index of all Expo docs with corrections to common LLM misconceptions. Follow its links to the specific page you need; never answer from memory.

## Commands

Use `bunx` instead of `npx` if the project uses bun (`bun.lock` present).

```bash
npx expo install <package>  # ALWAYS use instead of npm/yarn/pnpm/bun add — resolves SDK-compatible versions
npx expo start              # start the dev server
npx expo lint               # lint
npx tsc --noEmit            # typecheck
npx expo-doctor             # diagnose dependency and config issues
npx expo install --fix      # fix incompatible package versions
```

Run lint and typecheck before declaring any task done.

## Codebase

Read the guide for the area you are changing before editing: [docs/app.md](docs/app.md), [docs/backend.md](docs/backend.md), [voice/README.md](voice/README.md) or [chat/README.md](chat/README.md). [docs/README.md](docs/README.md) lists the rest, and [docs/changes.md](docs/changes.md) explains past decisions.

| Path | Contents |
|---|---|
| `src/` | Expo app. Routes in `src/app/`, screens in `src/screens/`, shared UI in `src/components.tsx` |
| `src/clinic.ts` | Care rules shared by the app and the backend |
| `backend/` | Cloudflare Worker, D1 migrations and the voice control plane |
| `voice/worker/` | Go service for live voice calls |
| `chat/` | Typed chat: `chat/api` is part of the Cloudflare Worker, `chat/worker` is a Go service |
| `scripts/` | Tests and maintenance scripts |
| `src/legacy/`, `backend/legacy/` | Retired code. Do not import or extend it |

Rules that are easy to break:

- Never edit `backend/postgres/schema.sql` or an applied migration, not even a comment. Add a new migration.
- Changing `src/clinic.ts` changes the backend too. Run both test suites.
- Check roles and record access in the Worker. Client checks are only for convenience.
- Build R2 keys with `fileKey()`, and delete derived files together with their source.
- Never log or commit tokens, patient data, transcripts or provider keys. Use synthetic data in tests.
- LiveKit is only for doctor consultations. Bloom voice uses `voice/worker`.
- Branch from `dev` and open pull requests against it. A merge to `dev` deploys the dev backend.
- Record new features and changed approaches in `docs/changes.md`.

Checks by area:

| Changed | Run |
|---|---|
| App | `npm run lint`, `npm run typecheck`, `npm test` |
| Backend or `src/clinic.ts` | The above, plus `npm run typecheck:backend` and `npm run test:cloud` |
| Go workers | `go vet ./...` and `go test ./...` in `voice/worker` or `chat/worker`. CI does not run these |
| Chat | The above that apply, plus `npm run test:chat` |

## Navigation & Routing

- Use **Expo Router** for all navigation. Routes live in `src/app/` — every file there is a screen, `_layout.tsx` files define navigators. Keep non-route code (components, hooks, utils) outside `src/app/`.
- Import `Link`, `router`, and `useLocalSearchParams` from `expo-router`.
- Docs: https://docs.expo.dev/router/introduction.md

## Building with EAS

Use EAS to build, sign, and submit the app in the cloud (`eas build`, `eas submit`) and to ship over-the-air updates (`eas update`) — no local Xcode or Android Studio required. Run EAS CLI as `bunx eas-cli <command>` in Bun projects, or `npx eas-cli@latest <command>` otherwise; substitute that for bare `eas` in docs examples.
Docs: https://docs.expo.dev/eas/index.md

## Rules

- If `ios/` and `android/` directories do not exist, they are generated (Continuous Native Generation). Never create or edit them by hand — configure native behavior in `app.json` and config plugins.
- Expo Go only includes its bundled native modules. After adding a library with native code, the app needs a development build: `npx expo run:ios|android` locally, or `eas build --profile development`.
- Prefer recommended Expo modules over third-party libraries, and check your available skills before adding dependencies. Docs: https://docs.expo.dev/versions/latest/index.md

- For app UI changes, update the shared component and verify every screen that reuses it. Keep variants for genuine flow differences only.
