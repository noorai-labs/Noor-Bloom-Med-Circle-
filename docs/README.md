# Bloom Med documentation

Start with [AGENTS.md](../AGENTS.md) for the rules, then the guide for the part you are changing.

| Area | Guide |
|---|---|
| Mobile app: routes, state, sync, UI | [app.md](app.md) |
| Cloudflare Worker: requests, access, data, tests | [backend.md](backend.md) |
| What changed, and the approach taken | [changes.md](changes.md) |
| Bloom chat: design, API, development and deployment | [chat/README.md](../chat/README.md) |
| Call archives (proposed) | [Audio and transcripts for Bloom Voice and video consultations](../chat/docs/design/call-archives.md) |
| Emergency contact alert (phase 2) | [emergency-contact-alert.md](design/emergency-contact-alert.md) |
| Live voice: architecture | [voice/README.md](../voice/README.md) |
| Live voice: providers, API, secrets, deploy, rollback | [voice/docs](../voice/docs) |
| Accounts, secrets and reminder setup | [backend/SETUP.md](../backend/SETUP.md) |
| CI, branch rules and Android builds | [dev-expo-ci.md](dev-expo-ci.md), [android-build-recovery.md](android-build-recovery.md) |
| Doctor video calls (LiveKit) | [self-hosted-consultations.md](self-hosted-consultations.md), [video-call-quickstart.md](video-call-quickstart.md) |
| Professional verification | [manual-verification-release.md](manual-verification-release.md) |
| Cloudflare account move | [cloudflare-account-migration.md](cloudflare-account-migration.md) |
| Design records | [PostgreSQL migration](design/postgres-migration-design.md), [UI concepts](design/README.md), [original voice pipeline](design/voice-pipeline-design.md) (retired push-to-talk design) |

## Keeping these current

- Update the guide in the same pull request as the behaviour it describes.
- Add an entry to [changes.md](changes.md) for a new feature, a changed approach or a retired one.
- Explain why, and name the file. Leave out line numbers and anything the code already says plainly.
- Never include secrets, patient data or real account details.
