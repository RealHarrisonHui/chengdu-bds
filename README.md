# Jersey Sponsor Auction

Live auction for sponsor spots on the team's Kelme kit, with a 3D preview so a bidder
sees exactly how their logo will look before paying. Inspired by
[brandmymac.com](https://brandmymac.com).

Goal: **£1,500** to cover training fees, kit and registration for the season, so nobody
on the team pays to play.

## Running it

```bash
npm install
npm run dev                       # http://localhost:3000
ADMIN_PASSWORD=... npm run dev    # to enable /admin
```

With no further setup, the auction runs on an in-memory store that resets when the server
restarts. Good for demoing to the team; useless for real bids, since a redeploy or an
idle scale-down on serverless wipes every row.

**For persistence**, add a Supabase project:

```bash
NEXT_PUBLIC_SUPABASE_URL=...      # Settings → API
SUPABASE_SERVICE_ROLE_KEY=...     # Settings → API — server-only, never NEXT_PUBLIC_
npm run dev
```

See `.env.example`. Both variables have to be set together — `src/lib/store/index.ts`
picks the backend by checking for both, and `src/lib/store/client.ts` warns if only one is
present rather than silently falling back to memory. Run the migration in
`supabase/migrations/0001_init.sql` against the project first (via the Supabase SQL editor,
or `supabase db push` with the CLI); `src/lib/store/supabase.ts` seeds the `spots` table
from `src/lib/zones.ts` itself on first use, so nothing else needs seeding by hand.

Both stores implement the same interface (`src/lib/store/index.ts`), so nothing outside
that file and the two backends knows which is active — except `/admin`, which shows a
banner when the memory store is live, since that's worth knowing before relying on it.

The concurrency guarantee moves backend to backend: in memory it's a promise chain that
only holds within one process; on Supabase it's the `FOR UPDATE` row lock inside
`place_bid()` plus the `bids_one_leader_per_spot` unique index, both in the migration —
the mechanism that actually matters once more than one server instance can be handling
bids.

```bash
npm test               # geometry + auction logic — safe to run any time, touches no database
npm run test:db        # database-backed checks — DESTRUCTIVE, see below
npm run prepare:model  # regenerate public/models/kit-shirt.glb from assets/
npm run build
```

`test:db` (`check:supabase` + `check:routes`) **deletes every row** in `bids`, `sponsors`,
`supporters` and `payment_events`, and resets `settings` to defaults. It is only safe
against a throwaway database.

These were briefly part of `npm test`, which was a mistake worth recording: `loadEnvConfig`
reads `.env.local` automatically, so once real credentials existed there, a routine
`npm test` wiped the live project. Guarding on `NODE_ENV !== 'production'` did not help —
a laptop pointed at the live database still has `NODE_ENV` unset.

So `scripts/guard.ts` now guards on **which host is targeted**, not on `NODE_ENV`. Anything
that isn't localhost or a private address is refused outright:

```bash
npm run test:db                                    # refused against a remote host
ALLOW_DESTRUCTIVE_DB_TESTS=yes npm run test:db      # explicit opt-in, wipes the target
```

To run them safely, point `NEXT_PUBLIC_SUPABASE_URL` at a local Postgres or a separate
development Supabase project.

## How it works

**Zones.** `src/lib/zones.ts` is the single source of truth: 12 spots, each a rectangle in
UV space on a named panel (front, back, two sleeves, collar). The auction inventory, the texture compositor and click
hit-testing all read from it, which is what keeps them in sync. Every zone has a
`sellable` flag — flip it to reserve a placement without touching anything else.

**The 3D kit.** The shirt is a real garment model — `public/models/kit-shirt.glb`, 10,526
verts, with shoulder seams, a collar and a hem. It replaced an earlier mesh generated in
code (an ellipse swept vertically); that version held the right UVs but read as a tube,
because a swept cross-section has no seams and no folds.

The model arrives from Blender already unwrapped into five UV islands, and they happen to
suit this app well:

- v runs top-down (`corr(v, world y) = -0.998`), matching the `flipY = false` upload, so
  there is no vertical flip anywhere.
- Texel density is near-uniform (~2000 px per world unit, anisotropy 0.95–1.0 on every
  island), so a logo drawn into a square pixel rect stays square on the mesh.
- Front and back are mirrored relative to each other, so text composited left-to-right
  reads correctly from both sides — a sponsor's logo isn't laterally flipped on the back.

So `ATLAS` in `src/lib/kit/atlas.ts` points straight at the model's own islands rather than
remapping its UVs, and everything downstream is unchanged: a zone is still a plain pixel
rect on a 2048² canvas (`src/lib/kit/compose.ts`), layered kit pattern → team branding →
sponsor logos → hints on unsold spots. That canvas becomes the material's `CanvasTexture`,
redrawn when bids change rather than per frame.

The shirt model comes from
[AriyanMLZM/threejs-react-TDesigner](https://github.com/AriyanMLZM/threejs-react-TDesigner)
(`src/assets/3d/tshirt.glb`), vendored here as `assets/tshirt-draco.glb`.

`npm run prepare:model` decodes that Draco-compressed source into the plain GLB the app
loads, and prints the measured UV islands. That trades 79KB-plus-decoder for a 444KB static file and no runtime Draco
dependency. Re-run it if the model is ever replaced, paste the printed rects into `ATLAS`,
and `npm run check:geometry` will confirm they match the mesh.

Clicking the shirt works by reading the UV at the raycast hit and looking up which zone
contains it — no invisible collider meshes.

> **UV convention:** the texture is uploaded with `flipY = false`, so a mesh UV maps
> directly onto canvas pixels, top-down, with no vertical flip anywhere. Getting this
> wrong is quiet — the mesh still renders, it just samples the wrong panel. Since the mesh
> is now an asset rather than generated code, `scripts/check-geometry.ts` reads the actual
> GLB, rediscovers its UV islands, and fails if they drift from `ATLAS` — so re-exporting
> the model with a different unwrap is caught here rather than by misplaced artwork.

**The page.** One narrow centred column, stacked: live stats and headline, the shirt on its
stage, then the auction list, supporter tiers and the FAQ. Layout modelled on
[rankbid.tattoo](https://rankbid.tattoo). Section widths widen as content gets denser
(760px hero → 900px auction), and the palette is deliberately light so the sponsor logos
carry the colour rather than competing with dark chrome.

Two patterns are lifted from that reference because they sell better than what was here
before. **Pins** (`src/components/kit/SpotPins.tsx`) float over the model showing each
spot's live price, expanding on hover or focus to a name and a Bid button. Each pin is a
single `<button>` rather than a chip wrapping one, so a tap works on touch where there is
no hover to reveal anything. `src/lib/kit/anchors.ts` is what makes them possible: zones are
authored in UV space, so it walks the mesh once to find the triangle containing each zone's
centre and interpolates a world position, then hides pins whose surface normal turns away
from the camera. **Auction cards** (`src/components/AuctionCard.tsx`) list every bid on a
spot rather than one row per spot, so a contested placement looks contested.

**Bidding.** Validation and insertion happen together under a lock, because two people
bidding on the same spot in the same second is the case that breaks read-then-write. The
in-memory store serialises through a promise chain; the Postgres version
(`supabase/migrations/0001_init.sql`) uses `SELECT … FOR UPDATE`. Both enforce: floor,
£2 minimum increment, spot open, auction open, and a per-spot 5-minute anti-snipe
extension. `scripts/check-auction.ts` fires 25 simultaneous identical bids and asserts
exactly one wins.

**Payments.** Everything goes through the `PaymentProvider` interface in
`src/lib/payments/`. Locally this is a mock that always succeeds. In production it is
Stripe: the deposit is charged when you bid and refunded if you are outbid; the remaining
80% is a Stripe Invoice after close. The charge is confirmed *before* the bid is inserted,
so a declined card cannot put a logo on the kit. Set `PAYMENTS=stripe` locally to talk to
Stripe; `npm test` never does, even if keys are in `.env.local`.

**Moderation is instant-display.** Logos appear on the kit the moment they upload, with no
approval queue. `/admin` gives one-click hide, which removes a logo from the public page
and the kit while still counting the money toward the goal. Uploads are validated by magic
bytes, not the client's MIME type; SVG is rejected since it can carry script.

## Before going live

- Apply migrations `0001`–`0004` on the live Supabase project (0004 creates the `logos`
  bucket, rate limits, and the charge-id path on `place_bid`).
- Set `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, Stripe keys,
  `STRIPE_WEBHOOK_SECRET` (endpoint `/api/payments/webhook`), `RESEND_API_KEY`,
  `MAIL_FROM`, `ADMIN_PASSWORD`, `CRON_SECRET`, and `NEXT_PUBLIC_SITE_URL`. Production
  503s the site without Supabase and 503s bids without Stripe.
- Point the Stripe webhook at `/api/payments/webhook` for `payment_intent.succeeded`.
- **Confirm sponsorship income routes through the club's account** rather than a personal
  Stripe account, and agree an acceptable-sponsor policy.
- **Ask Kelme for the source artwork.** The mockups are 964×677 and 997×719 with three
  views each, so a front panel is only ~220px wide — a ~4× upscale into the atlas. The
  pattern is currently redrawn procedurally in `src/lib/kit/pattern.ts`, which is sharp
  but approximate. Real artwork would look better.
- **Decide what replaces the shorts.** The model is a shirt only, so the two thigh spots
  became lower-flank spots on the front, and the £15 supporter tier moved from the shorts
  hem to the shirt's back hem. If shorts are actually being printed, they need their own
  model and atlas space rather than zones quietly relocated.
- **Check the league's kit rules** for restricted placements, then set `sellable: false`
  on any zone that can't be sold.
- **Set the deadline** in `/admin` to whenever the kit order actually has to go in.
- Fill in `NEXT_PUBLIC_CONTACT_EMAIL` so the privacy page has a controller address.

## A note on the target

12 spots reaching £1,500 means about £125 each, which is optimistic for a team with no
public profile. That's why the supporter tier exists — £5 for a name inside the collar,
£15 for a small logo on the shorts hem, no bidding, unlimited. Realistically a decent
share of the total comes from there rather than from local businesses. Expect partial
coverage of the 12 spots and treat a full sweep as the stretch.
