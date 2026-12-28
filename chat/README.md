# Bloom chat

Typed chat for the Bloom AI screen, sharing one conversation history with live voice.

Status: built and tested locally with fake AI providers. Not deployed, and not yet tried with real providers or on a phone.

| Document | Contents |
|---|---|
| [docs/design/chat-design.md](docs/design/chat-design.md) | Architecture, sessions, shared history, data, API, scaling, privacy and build order |
| [docs/api-contracts.md](docs/api-contracts.md) | Exact requests, events, signatures and settings |
| [docs/development.md](docs/development.md) | Code layout, running it locally, tests and common changes |
| [docs/deployment.md](docs/deployment.md) | Setup, checks, rotation and rollback |
| [docs/design/call-archives.md](docs/design/call-archives.md) | Proposed opt-in audio and transcript storage, playback and deletion for Bloom Voice and video consultations |

Call archives are a separate design and are not built.
