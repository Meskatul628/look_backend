# Tuki (Look) Backend — Engineering Blueprint

Production-grade **Node.js + TypeScript + Express + Prisma + MongoDB + Socket.IO + Agora** backend built with **Clean Architecture**, designed to mirror and power the Flutter client in [`../App`](../App).

## Documents in This Folder

| File | Purpose |
| :--- | :--- |
| [ARCHITECTURE.md](./ARCHITECTURE.md) | Clean Architecture layers, folder structure, Prisma + MongoDB Replica Set setup, Agora adapter pattern, security, error handling, and Flutter integration rules. |
| [DATABASE_SCHEMA.md](./DATABASE_SCHEMA.md) | Complete Prisma MongoDB schema (`@db.ObjectId`), indexes, relations, and atomic wallet ledger design covering all 19 Flutter features. |
| [API_CONTRACT.md](./API_CONTRACT.md) | Standardized REST (`/api/v1`) endpoints and Socket.IO events mapped 1-to-1 to `App/lib/features/*`, including request/response JSON and error codes. |
| [PROGRESS.md](./PROGRESS.md) | Module-by-module implementation & Flutter integration checklist (`[x]` / `[ ]`) so work can resume cleanly across sessions. |

## Core Stack

- **Runtime:** Node.js (LTS v20/v22) + TypeScript (`strict: true`)
- **HTTP Server:** Express.js + Zod validation + Pino structured logging
- **Database & ORM:** MongoDB (Replica Set enabled) + Prisma ORM (`@prisma/client`)
- **Real-Time:** Socket.IO (JWT-authenticated) for 1-to-1 chat, live room comments, gift events, PK score updates, and multi-guest requests
- **Live Video/Audio:** Agora RTC (`agora-token`) via an abstracted `ILiveTokenProvider` interface (runs with `MockLiveTokenProvider` during dev until client provides `AGORA_APP_ID` & `AGORA_APP_CERTIFICATE`)

## How We Work Together (Module-by-Module)

1. Read `PROGRESS.md` to see the next active module.
2. Check `DATABASE_SCHEMA.md` and `API_CONTRACT.md` for that module's exact models and JSON contracts.
3. Implement the Backend module under `Backend/src/modules/<module>/` following `ARCHITECTURE.md` and test its endpoints.
4. Integrate the corresponding `App/lib/features/<feature>/` (`models`, `datasources`, `repositories`, `bloc`) with the live Backend API.
5. Update `PROGRESS.md` checkboxes and commit.

# look_backend
