# Bol-Khata 📒🎙️

**Voice-first digital udhaar and jama bookkeeping for Indian kirana shopkeepers — powered by Wispr Flow dictation, Gemini AI, Express, Prisma, and PostgreSQL.**

---

## Table of Contents

- [1. About the Project](#1-about-the-project)
- [2. Key Features](#2-key-features)
- [3. Technology Stack](#3-technology-stack)
- [4. System Architecture](#4-system-architecture)
- [5. Project Structure](#5-project-structure)
- [6. Prerequisites](#6-prerequisites)
- [7. Local Development Setup (Without Docker)](#7-local-development-setup-without-docker)
- [8. Docker Setup](#8-docker-setup)
- [9. Environment Variables](#9-environment-variables)
- [10. API Documentation](#10-api-documentation)
- [11. Database Schema](#11-database-schema)
- [12. Security Notes](#12-security-notes)
- [13. Current Limitations](#13-current-limitations)
- [14. Future Improvements](#14-future-improvements)
- [15. Contributing](#15-contributing)
- [16. License](#16-license)

---

## 1. About the Project

Millions of small retail and *kirana* shopkeepers still track customer credit (**Udhaar**) and repayments (**Jama**) in handwritten paper notebooks (*khata*). Paper ledgers are slow to update during busy hours, difficult to search, prone to calculation errors, and easy to lose or damage.

**Bol-Khata** replaces manual ledger entries with a voice-first mobile workflow:

1. A shopkeeper speaks naturally (via **Wispr Flow** dictation into the app) or types a command in **Hindi, Hinglish, or English**.
2. **Gemini AI** parses the natural-language command into structured accounting intents.
3. **PostgreSQL + Prisma** serve as the single source of truth for customer balances, transaction records, and atomic ledger updates.
4. Before any credit or repayment is written to the database, the app presents a confirmation card (or **3 contextual clarification options** when a command is ambiguous) and provides spoken feedback using **expo-speech**.

---

## 2. Key Features

- **🎙️ Voice & Text Command Entry**: Works with Wispr Flow keyboard dictation or direct text input in **Hindi, Hinglish, and English**.
- **🧠 Gemini AI Natural-Language Parsing**: Interprets intents including `ADD_CREDIT`, `RECORD_REPAYMENT`, `REPAY_FULL_BALANCE`, `CHECK_BALANCE`, `GET_INITIAL_UDHAAR`, `GET_CUSTOMER_TRANSACTIONS`, `TODAY_SUMMARY`, `TODAY_UDHAAR_CUSTOMERS`, `ALL_OUTSTANDING_CUSTOMERS`, and `CREATE_CUSTOMER`.
- **❓ Interactive AI Clarification System**: When a command is ambiguous or has ASR errors, Gemini generates **3 contextual clickable options** (with customer disambiguation when multiple customers share a name) before any action is executed.
- **🔊 Spoken Feedback**: Uses `expo-speech` (`hi-IN`) to read out confirmations, balances, and clarification prompts.
- **👥 Customer Management & Individual Ledgers**: Create customers (with optional validated Indian phone numbers), search customers, view per-customer totals (`totalUdhaar`, `totalJama`, `outstandingBalance`), and inspect individual transaction histories.
- **💸 Atomic Udhaar & Jama Transactions**:
  - Enforces server-side customer row locking (`SELECT ... FOR UPDATE`), `idempotencyKey` deduplication, and repayment caps so `JAMA` cannot exceed outstanding balance.
  - Supports one-tap full balance repayment (`POST /api/transactions/repay-full`).
- **📊 Dashboard & Summaries**: Displays total outstanding balance, today's Udhaar and Jama totals (computed in `Asia/Kolkata` / IST), customer count, recent transactions, search, and type/date filters.

---

## 3. Technology Stack

| Layer | Technologies |
|---|---|
| **Mobile Frontend** | React Native `0.88.1`, Expo `~58.1.0`, TypeScript `~6.0.3`, `@expo/vector-icons`, `@expo-google-fonts/plus-jakarta-sans`, `expo-font`, `expo-status-bar`, `react-native-safe-area-context` |
| **Backend** | Node.js, Express `^5.3.0`, Zod `^4.6.7`, `cors`, `dotenv` |
| **Database & ORM** | PostgreSQL `16` (Docker local) / PostgreSQL, Prisma ORM `^6.19.0` (`@prisma/client`) |
| **AI Integration** | Google Gemini API via `@google/genai` (`^3.6.1`) with structured JSON schema output |
| **Voice Input & Speech** | Wispr Flow (OS-level keyboard dictation into `TextInput`), `expo-speech` (`~58.0.4`) for TTS |
| **Dev & Containerization** | Docker, Docker Compose, `nodemon` (`^3.1.14`) |

---

## 4. System Architecture

1. **Mobile Client (`frontend/App.tsx`)**: Captures dictated/typed text and sends HTTP JSON requests via `apiRequest` ([`frontend/src/services/apiClient.ts`](frontend/src/services/apiClient.ts)) to the Express backend configured by `EXPO_PUBLIC_API_BASE_URL`.
2. **Express API (`backend/server.js`)**: Routes requests to controllers (`customer`, `transaction`, `voice`, `dashboard`), validates payloads with Zod, and returns normalized JSON responses.
3. **Gemini Parsing (`backend/src/services/voice.service.js`)**: Calls `@google/genai` with `SYSTEM_INSTRUCTION` and a strict JSON `responseSchema`. Customer names, IDs, and balances are **never** trusted from AI output—they are always resolved from PostgreSQL.
4. **PostgreSQL & Prisma (`backend/src/config/prisma.js`)**: Executes queries, aggregates, and `FOR UPDATE` locked transactions with `Prisma.Decimal` precision.

```mermaid
flowchart LR
    U[Shopkeeper] -->|Wispr Flow Dictation / Text| APP[Expo React Native App]
    APP -->|expo-speech TTS| U
    APP -->|HTTPS / HTTP JSON| API[Express Backend :5001]
    API -->|POST /api/voice/parse| GEM[Gemini AI @google/genai]
    GEM -->|Structured Intent + 3 Options| API
    API -->|Prisma ORM| DB[(PostgreSQL 16)]
    DB -->|Authoritative Customers, Ledgers, Balances| API
    API -->|JSON Response| APP
```

---

## 5. Project Structure

```text
.
├── .env.example
├── .gitignore
├── docker-compose.yml
├── README.md
├── backend/
│   ├── .dockerignore
│   ├── .env.example
│   ├── .gitignore
│   ├── Dockerfile
│   ├── package.json
│   ├── package-lock.json
│   ├── prisma.config.ts
│   ├── server.js
│   ├── prisma/
│   │   ├── schema.prisma
│   │   └── migrations/
│   │       ├── migration_lock.toml
│   │       └── 20261129155500_init_customer_transaction/
│   │           └── migration.sql
│   └── src/
│       ├── config/
│       │   └── prisma.js
│       ├── controllers/
│       │   ├── customer.controller.js
│       │   ├── dashboard.controller.js
│       │   ├── transaction.controller.js
│       │   └── voice.controller.js
│       ├── routes/
│       │   ├── customer.routes.js
│       │   ├── dashboard.routes.js
│       │   ├── transaction.routes.js
│       │   └── voice.routes.js
│       └── services/
│           ├── customer.service.js
│           ├── dashboard.service.js
│           ├── transaction.service.js
│           └── voice.service.js
└── frontend/
    ├── .env.example
    ├── .gitignore
    ├── App.tsx
    ├── app.json
    ├── index.ts
    ├── package.json
    ├── tsconfig.json
    ├── assets/
    └── src/
        ├── config/
        │   └── api.ts
        ├── services/
        │   ├── apiClient.ts
        │   └── bolKhataApi.ts
        └── utils/
            ├── format.ts
            └── transactionSearch.ts
```

---

## 6. Prerequisites

- **Node.js** (LTS `v20+` recommended; matches `node:20-bookworm-slim` in `backend/Dockerfile`) and **npm**
- **Docker Desktop** (or Docker Engine with Docker Compose) for containerized backend + PostgreSQL
- **PostgreSQL 16** (if running locally without Docker)
- **Gemini API Key** (required for `/api/voice/parse`)
- **Expo Go** (Android/iOS) to run and test the mobile frontend locally

---

## 7. Local Development Setup (Without Docker)

### 1. Backend Setup

```bash
cd backend
npm install
cp .env.example .env
```

Edit `backend/.env` with your local PostgreSQL `DATABASE_URL` and `GEMINI_API_KEY`, then generate Prisma Client, run migrations, and start the server:

```bash
npx prisma generate
npx prisma migrate deploy
npm run dev
```

Or run without `nodemon`:

```bash
npm start
```

### 2. Frontend Setup

```bash
cd frontend
npm install
cp .env.example .env
```

Edit `frontend/.env` and set `EXPO_PUBLIC_API_BASE_URL` to your machine's LAN IP (e.g., `http://192.168.1.10:5001`) so a physical phone on the same Wi-Fi can reach the backend, then start Expo:

```bash
npx expo start
```

---

## 8. Docker Setup

`docker-compose.yml` starts two services for a reproducible local/demo environment:

- **`db`** (`postgres:16-alpine`): Local PostgreSQL 16 database with a persistent named volume (`postgres_data`) and `pg_isready` health check.
- **`backend`** (`./backend/Dockerfile`): Express API server that waits for `db` to become healthy, connects using hostname `db` on port `5432`, runs `npx prisma migrate deploy`, and starts `npm start` on port `5001`.

> **Note:**
> - This Docker PostgreSQL database is strictly for local development and demo use—do **not** use it as your production database. It is completely separate from any hosted Supabase database.
> - Docker Compose does **not** start the Expo mobile frontend (`frontend/`). Run the Expo CLI separately on your host machine.
> - A valid `GEMINI_API_KEY` is required for `/api/voice/parse`, but the database and `GET /health` check work without it.

### Commands

1. Create a root `.env` from the template and add your `GEMINI_API_KEY`:

```bash
cp .env.example .env
```

2. Build and start PostgreSQL + the Express backend:

```bash
docker compose up --build
```

3. Verify backend health:

```bash
curl http://localhost:5001/health
```

Expected response when healthy:

```json
{"success":true,"message":"Bol-Khata backend is running","database":"connected"}
```

4. View logs or stop containers:

```bash
docker compose logs -f
docker compose down
```

---

## 9. Environment Variables

Sources of truth: [`.env.example`](.env.example), [`backend/.env.example`](backend/.env.example), and [`frontend/.env.example`](frontend/.env.example).

| Variable | Purpose | Where It Belongs | Required |
|---|---|---|---|
| `POSTGRES_USER` | Local Docker PostgreSQL username (default `postgres`) | Root `.env` (Docker Compose) | Optional (has default) |
| `POSTGRES_PASSWORD` | Local Docker PostgreSQL password (default `postgres`) | Root `.env` (Docker Compose) | Optional (has default) |
| `POSTGRES_DB` | Local Docker PostgreSQL database name (default `bol_khata`) | Root `.env` (Docker Compose) | Optional (has default) |
| `POSTGRES_PORT` | Host port mapped to PostgreSQL `5432` (default `5432`) | Root `.env` (Docker Compose) | Optional (has default) |
| `DATABASE_URL` | PostgreSQL connection string used by Prisma | `backend/.env` (or auto-composed in `docker-compose.yml`) | Yes |
| `PORT` | Express server listening port (default `5001`) | Root `.env` / `backend/.env` | Optional (default `5001`) |
| `NODE_ENV` | Node runtime mode (e.g., `development` or `production`) | Root `.env` / `backend/.env` | Optional |
| `GEMINI_API_KEY` | Google Gemini API key for `@google/genai` voice parsing | Root `.env` / `backend/.env` | Yes (for AI voice parsing) |
| `GEMINI_MODEL` | Gemini model ID (defaults to `gemini-3.5-flash-lite` in code) | Root `.env` / `backend/.env` | Optional |
| `EXPO_PUBLIC_API_BASE_URL` | Base URL of the Express backend reachable by the Expo app | `frontend/.env` | Yes (for frontend) |

---

## 10. API Documentation

All routes are mounted in [`backend/server.js`](backend/server.js).

### Health

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/health` | Verifies Express server and PostgreSQL connectivity (`SELECT 1`) |

### Customers ([`backend/src/routes/customer.routes.js`](backend/src/routes/customer.routes.js))

| Method | Endpoint | Purpose |
|---|---|---|
| `POST` | `/api/customers` | Create a customer (`{ name, phone? }`, validates Indian phone format) |
| `GET` | `/api/customers` | List customers (supports `?search=` query) |
| `GET` | `/api/customers/:id` | Get a single customer by ID |
| `GET` | `/api/customers/:id/balance` | Get `totalUdhaar`, `totalJama`, and `outstandingBalance` |
| `GET` | `/api/customers/:id/ledger` | Get customer details, balance totals, and ordered transaction history |

### Transactions ([`backend/src/routes/transaction.routes.js`](backend/src/routes/transaction.routes.js))

| Method | Endpoint | Purpose |
|---|---|---|
| `POST` | `/api/transactions` | Record an atomic `UDHAAR` or `JAMA` transaction (`customerId`, `type`, `amount`, optional `description`, `originalText`, `idempotencyKey`) |
| `POST` | `/api/transactions/repay-full` | Clear a customer's full remaining balance atomically |
| `GET` | `/api/transactions` | List transactions (supports `?customerId=`, `?type=UDHAAR\|JAMA`, `?period=today`) |

### Voice & Clarification ([`backend/src/routes/voice.routes.js`](backend/src/routes/voice.routes.js))

| Method | Endpoint | Purpose |
|---|---|---|
| `POST` | `/api/voice/parse` | Parse `{ text }` via Gemini AI and resolve customers/ambiguity against PostgreSQL |
| `POST` | `/api/voice/resolve-clarification` | Execute a selected read-only clarification option or return a `confirmation_required` payload for write intents |

### Dashboard ([`backend/src/routes/dashboard.routes.js`](backend/src/routes/dashboard.routes.js))

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/dashboard/summary` | Overall `totalOutstanding`, `todayUdhaar`, `todayJama` (IST), and `totalCustomers` |
| `GET` | `/api/dashboard/recent-transactions` | Latest 10 transactions with customer names |
| `GET` | `/api/dashboard/today-udhaar-customers` | Customers who took Udhaar today (IST), aggregated per customer |
| `GET` | `/api/dashboard/outstanding-customers` | All customers with positive outstanding balances |

---

## 11. Database Schema

Defined in [`backend/prisma/schema.prisma`](backend/prisma/schema.prisma):

- **`Customer`**: Stores `id` (PK), `name` (indexed), `phone` (optional), and `createdAt`.
- **`Transaction`**: Stores `id` (PK), `customerId` (FK → `Customer.id`, `ON DELETE RESTRICT`), `type` (`TransactionType` enum: `UDHAAR` | `JAMA`), `amount` (`Decimal(10, 2)`), `description` (optional), `originalText` (optional), `idempotencyKey` (`UNIQUE`), and `createdAt` (indexed on `[customerId, createdAt]`).

```mermaid
erDiagram
    Customer ||--o{ Transaction : "has many"
    Customer {
        Int id PK
        String name
        String phone
        DateTime createdAt
    }
    Transaction {
        Int id PK
        Int customerId FK
        TransactionType type "UDHAAR | JAMA"
        Decimal amount "Decimal(10,2)"
        String description
        String originalText
        String idempotencyKey UK
        DateTime createdAt
    }
```

---

## 12. Security Notes

- **Keep secrets in ignored `.env` files**: `.env` and `.env.*` are ignored via [`.gitignore`](.gitignore), [`backend/.gitignore`](backend/.gitignore), and [`frontend/.gitignore`](frontend/.gitignore). All `.env.example` files contain placeholders only.
- **Never commit real credentials or customer data**: Keep `GEMINI_API_KEY` and `DATABASE_URL` strictly outside version control.
- **No authentication or multi-shopkeeper isolation**: The current backend does not implement user authentication, API authorization, rate limiting, or separate shopkeeper accounts. All requests operate on a single shared ledger.
- **Intended scope**: This version is intended for controlled hackathon demonstration and local development use, not as an unrestricted public financial service.

---

## 13. Current Limitations

- Single-tenant database schema (no multi-shopkeeper accounts or login).
- No authentication/rate limiting on `/api/*` endpoints.
- Voice dictation relies on OS-level Wispr Flow keyboard input rather than an embedded in-app audio recorder.
- Not yet deployed to a public cloud host or built/published as a standalone Play Store APK.

---

## 14. Future Improvements

*(Planned ideas — not currently implemented)*

- Shopkeeper authentication (OTP/JWT) and per-shopkeeper isolated ledgers (`shopkeeperId` scoping).
- API rate limiting and stricter CORS origin allowlisting for production hosting.
- Standalone Android APK builds via Expo EAS Build and cloud deployment (e.g., Render + Supabase PostgreSQL).
- WhatsApp/SMS payment reminders for customers with pending Udhaar.

---

## 15. Contributing

1. Fork the repository and create a feature branch from `main`:
   ```bash
   git checkout -b feat/your-feature-name
   ```
2. Follow the local or Docker setup instructions above and ensure no `.env` files or secrets are staged.
3. Commit your changes and open a Pull Request against `main`.

---

## 16. License

No repository-level license has currently been specified. *(Note: `frontend/LICENSE` is the default MIT license bundled with the Expo template.)*
