# Chengdu BDS — 3D Football Kit Sponsor Auction

![Next.js](https://img.shields.io/badge/Next.js_16-000000?style=for-the-badge&logo=nextdotjs&logoColor=white)
![React](https://img.shields.io/badge/React_19-101820?style=for-the-badge&logo=react&logoColor=61DAFB)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white)
![Three.js](https://img.shields.io/badge/Three.js-000000?style=for-the-badge&logo=threedotjs&logoColor=white)
![Supabase](https://img.shields.io/badge/Supabase-3ECF8E?style=for-the-badge&logo=supabase&logoColor=white)
![Stripe](https://img.shields.io/badge/Stripe-635BFF?style=for-the-badge&logo=stripe&logoColor=white)

An interactive full-stack sponsorship auction platform for an amateur football team, featuring a **real-time 3D jersey preview** where prospective sponsors can try on their logo and bid on 12 kit placements.

**Live Demo:** [chengdubds.com](https://www.chengdubds.com/) *(interactive prototype — sponsor data and Stripe payments run in test mode)*

---

## Key Features & Engineering Highlights

### Interactive 3D Kit & Dynamic UV Texture Compositor
- **Real 3D Garment Mesh:** Loads a 10,526-vertex unwrapped garment model (`public/models/kit-shirt.glb`, decoded from Draco-compressed `assets/tshirt-draco.glb` via `npm run prepare:model`) using **Three.js** and **React Three Fiber**.
- **UV-Space Texture Compositing:** Composites kit patterns, club branding, and live sponsor logos onto a single `2048×2048` offscreen `CanvasTexture` (`src/lib/kit/compose.ts`) mapped across 5 UV islands — redrawn only on bid updates rather than per frame.
- **Zero-Collider Hit-Testing & 3D Floating Pins:** Clicking the jersey reads the raycast hit UV directly against `src/lib/zones.ts` (single source of truth for inventory, compositing, and hit-testing). Floating price pins (`SpotPins.tsx`) anchor to interpolated mesh triangles and automatically hide when their surface normal faces away from the camera.
- **Geometry Drift Checks:** `scripts/check-geometry.ts` parses the GLB binary, rediscovers UV islands, and fails CI/tests if UV coordinates drift from `ATLAS`.

### Concurrency-Safe Bidding & Stripe Payments
- **Atomic Row-Locked Bidding:** Prevents race conditions on simultaneous bids using PostgreSQL `SELECT ... FOR UPDATE` row locks inside `place_bid()` plus a unique active-leader index (`supabase/migrations/`), enforcing floor prices, £2 minimum increments, and a **5-minute anti-snipe extension**. Verified by `scripts/check-auction.ts`, which fires **25 simultaneous identical bids** and asserts exactly one succeeds.
- **Pluggable Store & Payment Providers:** Shared TypeScript interfaces (`src/lib/store/` and `src/lib/payments/`) support zero-config local runs (in-memory store + mock payments) and production deployments (**Supabase Postgres + Storage** and **Stripe**).
- **End-to-End Stripe Lifecycle:** Charges deposits on bid confirmation before inserting bids, automatically refunds outbid sponsors, handles webhooks (`/api/payments/webhook`), closes auctions via cron (`/api/cron/close`), invoices winners for the remaining 80%, and sends notifications via **Resend**.

### Security & Safety Guards
- **Safe Logo Uploads:** Validates uploaded files by **magic bytes** rather than client MIME types and rejects SVGs to prevent stored XSS (`src/lib/uploadLogo.ts`).
- **Admin Moderation & Rate Limiting:** Password-gated `/admin` panel supports one-click logo moderation without affecting funding totals; API endpoints enforce request rate limiting (`src/lib/rateLimit.ts`).
- **Destructive Test Guard:** `scripts/guard.ts` inspects the target database host (not just `NODE_ENV`) and refuses destructive DB integration tests against non-local hosts unless explicitly opted in.

---

## Architecture

```mermaid
flowchart LR
    UI["Next.js App + Three.js 3D Kit (CanvasTexture, UV Raycasting)"] --> API["Next.js API Routes (/api/bids, /api/upload, /api/admin)"]
    API --> Store["Store Abstraction (In-Memory / Supabase Postgres FOR UPDATE)"]
    API --> Storage["Supabase Storage (Magic-byte validated logos)"]
    API --> Pay["PaymentProvider (Mock / Stripe Intents & Webhooks)"]
    API --> Mail["Resend (Outbid & winner emails)"]
    Cron["Vercel Cron (/api/cron/close)"] --> Pay
```

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend & 3D** | Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4, Three.js, React Three Fiber, `@react-three/drei` |
| **Backend & Database** | Next.js API Routes, Supabase (PostgreSQL, Storage, SQL Migrations) |
| **Payments & Email** | Stripe (`@stripe/stripe-js`, PaymentIntents, Invoices, Webhooks), Resend |
| **Hosting & Tooling** | Vercel (Deployment & Cron), `tsx` automated verification scripts, ESLint |

---

## Repository Structure

```text
chengdu-bds/
├── assets/                     # Source Draco GLB mesh & UV panel metadata
├── public/models/              # Decoded static kit-shirt.glb served to Three.js
├── scripts/                    # Automated checks (geometry, concurrent bids, DB/route tests, model prep)
├── supabase/migrations/        # Postgres schema, FOR UPDATE bid RPC, hold lifecycle & storage buckets
└── src/
    ├── app/                    # Next.js pages (/admin, /support, /privacy, /terms) & API routes
    ├── components/             # Auction UI, BidDialog, TryOnDialog, AdminPanel & kit/ 3D viewer
    └── lib/                    # Store backends, Stripe provider, UV atlas/compositor, rate limiter
```

---

## Local Setup & Testing

### Quick Start (In-Memory Mode — No External Keys Required)

```bash
npm install
npm run dev
# Open http://localhost:3000
```

To enable the `/admin` moderation panel locally:

```bash
ADMIN_PASSWORD=your-password npm run dev
```

### Full Stack (Supabase + Stripe)

Copy `.env.example` to `.env.local` and configure your Supabase, Stripe, and Resend keys, then apply the migrations in `supabase/migrations/0001_init.sql` through `0004_production.sql`.

### Verification Scripts

```bash
npm test                 # Geometry UV checks + 25-concurrent-bid stress test (safe, no DB touched)
npm run prepare:model    # Re-decode assets/tshirt-draco.glb into public/models/kit-shirt.glb
npm run build            # Production Next.js build
npm run test:db          # Destructive Supabase + API route checks (blocked on remote hosts by default)
```
