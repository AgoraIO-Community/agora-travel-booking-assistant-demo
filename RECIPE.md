# Agora Travel Booking Assistant Demo

## 1. Overview

Edit a Bar Harbor or Acadia trip brief, compare seeded lodging offers and refresh the selected offer before confirming. A price change requires fresh review. Successful confirmation saves a Sandbox reservation. Airport guidance is separate and transport remains unpriced.

## 2. Try the Demo

Run the app using [local setup](README.md#run-it). Choose `Review travel plans`, allow microphone access and try:

- I would like to change my trip. What should I prepare?
- Help me summarize a question for my travel provider.

Use the Sandbox workspace to review and confirm the transaction. The receipt is separate from the current-call transcript.

## 3. Architecture & Tech Stack

The browser uses Agora RTC for audio and RTM for transcript and Agent events. Next.js routes use lib/travel-store.ts for workspace state and signed voice tools. SQLite holds seeded Sandbox records.

Next.js 16, React 19, TypeScript, agora-agents, Agora RTC/RTM and the adopted agent-ui components provide the existing voice lifecycle.

## 4. Prerequisites & Configuration

Use Node.js 24, pnpm 9.15.9 and an Agora project with RTC, Signaling and Conversational AI. Configure `env.local.example` in `.env.local`.

| Variable | Required | Exposure |
| --- | --- | --- |
| `NEXT_PUBLIC_AGORA_APP_ID` | Yes | Public; build and runtime |
| `NEXT_AGORA_APP_CERTIFICATE` | Yes | Server runtime only |

The default managed pipeline needs no vendor key. Use Node.js 24 and pnpm 9.15.9. Set `SCENARIO_DB_PATH` to a writable persistent volume path when deploying durable Sandbox records. Set `SCENARIO_TOOL_BASE_URL` to a reachable HTTPS origin serving the same workspace state for hosted agent tools. Local HTTP still supports form actions.

## 5. Quick Start

~~~bash
pnpm install --frozen-lockfile
pnpm run doctor
pnpm run dev
~~~

Create .env.local from env.local.example only when absent, fill the two required values, and open http://localhost:3000. Keep existing credentials when reusing a checkout.

## 6. How It Works

The browser keeps the current-call transcript and Inspector state in memory. SQLite keeps seeded Sandbox business state on disk. A signed HttpOnly browser cookie scopes workspace reads and writes and supplies the same participant scope to signed voice tools. This is demo session isolation.

See [current capabilities](README.md#what-you-can-do) for the Sandbox workflow and [verification guidance](AGENTS.md#verification-and-maintenance) for checks.

Each session ends automatically after 10 minutes; choose Start again to continue.

## 7. Customize for Your Business

Edit lib/agent-config.ts for the role, workflow, greeting and static public reference material. Edit lib/presentation.ts for the scenario entry and visible identity. Keep lib/runtime-profile.ts aligned with the invite route. The seeded adapter lives in lib/travel-store.ts.

## 8. Deployment & Validation

Follow [deployment instructions](README.md#deployment). Run pnpm run verify; run pnpm run verify:docker separately when checking the container. Supply the public App ID at build and runtime and keep the App Certificate server-only.

Mocked startup and build checks do not establish real speech quality or hosted connectivity. Verify actual two-way speech, transcript, interruptions, error handling and clean stop with real project credentials.

## Usage FAQ

Choose FAQ in the header to read scenario-specific usage answers in a right-side drawer. It is available before starting a conversation and does not start a session.
