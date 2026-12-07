# Caddie Cam — Phase 1 Plan: Social + Backend/Accounts/Sync Foundation

Date: 2026-12-07. Author: Phase 1 social agent. Inputs: `docs/AUDIT.md`, `public/golf/js/{store,core,ui-track,ui-bag,calib}.js`.
Status: plan only, no app code changed. **Section 6 (data model) is the canonical schema other plans build on.**

## 1. Goals & scope

| Tier | Feature | Definition of done |
|---|---|---|
| P0 | Accounts | Sign up / sign in / sign out / delete account in-app; app fully usable signed out (local-only). |
| P0 | Save rounds | Rounds, holes, scores, shots, clubs sync to the cloud; survive device loss; work offline and sync later. |
| P0 | Friends | Request / accept / decline / remove / block; find by handle or invite link/QR. No contact upload. |
| P0 | Activity feed | Reverse-chronological feed of own + friends' completed rounds the viewer is allowed to see. |
| P1 | Recap card | Client-rendered PNG (score, to-par, highlights, best shot on hole sketch) shared via Web Share. |
| P1 | Games | Skins, Nassau (with presses), match play with handicap strokes by stroke index, live group scoring. Points only, no money handling. |
| P1 | Privacy | Per-round visibility `private|friends|public`, private by default; live location only via explicit per-round opt-in; data export and delete. |
| P2 (Pro) | Friends' swing videos + tracer; live round following | Deferred; design hooks only (section 12). |

Out of scope here: stats/handicap math (stats plan), course data sourcing/licensing (course plan), AI coach.

## 2. Current state (from audit + code)

- No backend, no accounts, no ids beyond `uid()` = `Date.now().toString(36)+random(5)` (`store.js:52`).
- Whole state `S = { v:1, settings, clubs[], shots[], rounds[], activeRoundId, lastClubId }` in one `localStorage` key `golf.caddie.v1` (`store.js:2`), debounced full-JSON writes, ~5 MB quota shared with the host site's other apps.
- Deletes are hard (`splice`/`filter`), no `updatedAt`, no tombstones, `v` never read, no migrations.
- Round = embedded copy of course holes + `scores{holeNo:{putts,pen,strokes}}`; course never persisted as its own entity (`core.js:100-110`).
- Sharing today: single-shot replay via `MediaRecorder` + `navigator.share({files})` with download fallback (`ui-track.js:493-512`); backup = full-state JSON download/import (`ui-bag.js:144-147`).
- Moving to `BILSHUP/caddie-cam` on its own Vercel domain = new origin = **empty storage** for every existing user unless migrated (section 5.4).

## 3. Backend recommendation: Supabase

**Choice: Supabase (Postgres + Auth + RLS + Realtime + Storage), Pro plan for production, Free plan for dev/preview.**

Why:
1. **Relational fits the domain.** Friends-of-friends visibility, feeds, games across rounds, per-club stats are joins. Postgres + RLS expresses "friends can read this round" as one policy; Firestore rules can't join and bill per document read (feeds become read-heavy).
2. **No build step needed.** `@supabase/supabase-js` ships an ESM build; we **vendor** it into `vendor/` (like Leaflet) rather than load from a CDN at runtime, so the PWA boots offline and we pin the supply chain.
3. **RLS makes the public client key safe** (publishable key is "safe to expose online"; data protection comes from RLS on every table) — https://supabase.com/docs/guides/api/api-keys
4. **Realtime** for live group scoring (Broadcast with private-channel authorization via RLS on `realtime.messages`) — https://supabase.com/docs/guides/realtime/authorization
5. **Storage** with the same RLS model for thumbnails now and video later.
6. Plain Postgres = exit path (pg_dump to Neon/RDS) if we outgrow it.

Alternatives considered:

| Option | Pros | Cons | Verdict |
|---|---|---|---|
| Supabase | Postgres+Auth+RLS+Realtime+Storage in one; Free: 50k MAU, 500 MB DB, 1 GB storage, 200 realtime conns; Pro $25/mo: 100k MAU, 8 GB DB, 100 GB storage, 250 GB egress, 500 realtime conns ([pricing](https://supabase.com/pricing.md)) | Free projects **pause after 1 week inactivity** ([pausing](https://supabase.com/docs/guides/platform/free-project-pausing)); offline sync is DIY | **Pick** |
| Firebase | Firestore has built-in offline cache; Auth 50k MAU on Spark ([pricing](https://firebase.google.com/pricing)) | NoSQL, no joins; Spark caps 50k reads/20k writes per day; feed = many billed reads; rules can't express friend joins cheaply; Google lock-in | No |
| Vercel-native (Neon + functions) | Neon Free: 1 GB/project, 100 CU-h, scale-to-zero, Managed Better Auth up to 60k MAU ([pricing](https://neon.com/pricing)) | We'd hand-write every API route, authz, realtime (no WebSocket fan-out on Vercel functions) and storage | Fallback if Supabase fails us |
| PocketBase | Single Go binary, SQLite, auth + realtime, cheap | Needs an always-on host outside Vercel; single-node; we own backups/upgrades/scaling | No |

**Cost estimate** (assumptions: active golfer ≈ 20 rounds/yr × ~80 shots; shot row ≈ 1 KB without replay; calib replay records go to Storage, ~10–30 KB each; ≤3% of MAU concurrently live-scoring):

| Scale | Plan | DB | Realtime | Est. monthly |
|---|---|---|---|---|
| 100 users | Pro (Free is fine for beta but pausing + no backups make it unsuitable for real data) | <0.5 GB | <20 conns | **$25** (Free $0 for closed beta) |
| 10k MAU | Pro + maybe Small compute | ~15–25 GB/yr → +$1–3/mo at $0.125/GB | ~300 peak conns (500 included) | **~$30–75/mo** (compute upgrade dominates; verify in dashboard) |
| P2 video (2k Pro users × 50 clips × 10 s) | Cloudflare Stream or Supabase Storage | ~17k stored min → ~$85/mo Stream ($5/1k min stored, $1/1k min delivered, [Stream pricing](https://developers.cloudflare.com/stream/pricing/)); or ~500 GB on Supabase ≈ $11/mo storage but egress at $0.09/GB dominates (2.5 TB views ≈ $200) | — | **$100–250/mo** |

Vercel Hobby is non-commercial; plan on Vercel Pro ($20/seat) once monetised (owner to confirm).

**Secrets and keys stay out of git**
- Vercel env vars: `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` (public by design), `SUPABASE_SECRET_KEY` (server only, bypasses RLS), `APPLE_*` signing material. Separate values for Preview vs Production (two Supabase projects: `caddie-dev`, `caddie-prod`).
- Static app gets config from `GET /api/config` (Vercel function returning URL + publishable key, `Cache-Control: max-age=3600`); service worker caches it for offline boot. Nothing key-like is committed, and preview deployments point at dev automatically.
- Use the new `sb_publishable_…` / `sb_secret_…` keys, not legacy `anon`/`service_role` JWTs (deprecated early 2027 per the API-keys doc).
- `.gitignore`: `.env*`, `supabase/.temp`, `*.p8`. Add a secret-scan (gitleaks) step in CI.
- Secret key is used only in `/api/*` functions: account deletion, Apple token revocation, data export bundle, public share OG pages.
- Every table: `alter table … enable row level security` + CI check that fails if any `public` table lacks RLS.

## 4. Auth

- **Accounts optional.** App works fully signed out (local-only), required by App Store 5.1.1(v) if it goes native ("If your app doesn't include significant account-based features, let people use it without a login") — https://developer.apple.com/app-store/review/guidelines/
- **v1 methods:** (1) **Email magic link / 6-digit OTP** (OTP is better in an installed PWA because the link opens in Safari, not the home-screen app's separate storage); (2) **Sign in with Apple** (`signInWithOAuth({provider:'apple'})`); (3) Google optional.
- **Guideline 4.8:** if any third-party login (Google) is offered in a native build, an equivalent privacy-preserving login (Sign in with Apple qualifies) must also be offered. Ship Apple alongside Google from day one so the native wrapper doesn't need auth rework.
- Apple web OAuth requires **rotating the client secret every 6 months** from the `.p8` key, or sign-in breaks; Apple doesn't return the full name via OAuth so we ask for display name in onboarding — https://supabase.com/docs/guides/auth/social-login/auth-apple. Owner action: calendar reminder or scheduled rotation script.
- **Passkeys:** Supabase passkeys are *experimental* and can only be registered by an existing confirmed user — https://supabase.com/docs/guides/auth/passkeys. Offer "Add a passkey" in settings behind a flag, not as primary sign-up.
- **Account deletion (5.1.1(v)):** in-app, full delete (not deactivate), includes shared UGC, Sign in with Apple token revocation via REST — https://developer.apple.com/help/app-review/guideline-reference/5-1-1-account-deletion. Flow: re-auth (OTP) → `/api/delete-account` → revoke Apple token → delete Storage objects → `auth.admin.deleteUser` → `on delete cascade` wipes all rows → local IDB wipe prompt.
- **Linking local data on first sign-in:** local rows have `owner_id = null`; on sign-in we set `owner_id` and push. If the account already has cloud data, merge (UUIDs never collide) and show "Imported N rounds from this device".
- Session tokens live in IndexedDB (custom storage adapter), refresh on reconnect; offline the app keeps working on local data with a stale session.

## 5. Sync architecture

### 5.1 Principles
- **IndexedDB is the source of truth on device**; UI reads/writes local only, never awaits the network.
- One object store per synced table, mirroring section 6 shapes (camelCase on client, snake_case on server, mapped in one `schema.js`).
- `S` stays as an in-memory view for the existing UI during transition (a `repo.js` facade with `getRounds()`, `putShot()`… writes IDB + outbox, then calls `changed()`), so UI modules migrate incrementally.
- IDs: **UUIDv7** generated on device (time-ordered, index-friendly; ~15-line helper over `crypto.getRandomValues`).
- Wrapper: vendored `idb` (~1 KB ESM) or a 60-line hand-written promise wrapper. Request `navigator.storage.persist()` after first saved round.

### 5.2 Row metadata (every syncable row)
`id uuid`, `owner_id uuid`, `created_at`, `updated_at` (server-assigned by trigger, used for pull cursors), `client_updated_at` (HLC string `"<ms>-<counter>-<deviceId>"`, used for conflict resolution), `deleted boolean` (tombstone), `rev int` (incremented by server).
Client-only fields: `_dirty`, `_syncedRev`.

### 5.3 Push / pull
- **Outbox:** each local mutation appends `{table, id, op:'upsert', patch, hlc}` to an `outbox` store (coalesced per row). Flush on: app start, `online` event, `visibilitychange→visible`, after round end, every 30 s while online. No Background Sync on iOS, so flush is foreground-only.
- **Push:** `rpc('sync_push', {rows})` per table batch (≤200 rows). Server function (security invoker, RLS applies) upserts only if `incoming.client_updated_at > existing.client_updated_at` (row-level LWW on HLC); returns the winning row so the client converges.
- **Pull:** per table `select … where updated_at > cursor - interval '10 seconds' order by updated_at, id limit 500` (overlap window covers commit-order skew; merges are idempotent). Cursor per table in a `meta` store. Pull = own rows + rows visible via RLS that the client caches (friends' rounds for the feed only, read-only).
- **Tombstones:** deletes set `deleted=true`; nightly `pg_cron` purges tombstones older than 90 days; clients whose cursor is older than 90 days do a full resync.
- **Merge rules:**
  - Default: row-level LWW by HLC (single owner, multiple devices — rare conflicts).
  - `hole_scores`: one row per (round, hole) so different holes never conflict; within a row LWW is acceptable.
  - `shots`: append-mostly; edits LWW; a delete beats an edit only if its HLC is newer.
  - `settings` (on `profiles`): per-field merge (jsonb keys, each with its own HLC) since phone and tablet tweak different settings.
- **Live group scoring conflicts:** two devices may enter the same player's score on the same hole. Rows are `game_scores(game_id, player_id, hole_no)`, LWW by HLC, **but** server keeps `prev_strokes` + `entered_by`; when a write overwrites a different value from a different device within the same hole window, clients show "Ana changed Ben's 5 → 4 on hole 7 — keep / revert". Optional per-game "scorekeeper only" mode avoids conflicts entirely.

### 5.4 Migration: localStorage → IndexedDB, and the origin move
1. **Schema mapper `migrate-v1.js` (pure, unit-tested):** legacy `S` → v2 rows. New UUIDv7 per entity with `legacy_id` kept; `ts` → `created_at`; `round.holes` → `courses/holes/tees` (course keyed by OSM id, e.g. `osm:w123`); `round.scores{n}` → `hole_scores`; `clubs` → one default `bag` + `clubs`; shots keep `launch/predicted/actual`; `calib` replay → IDB blob store (`calib.thumb` dataURL → Blob). `shot.clubId 'c6'` and `roundId` remapped via an id map.
2. **Same-origin upgrade:** on first boot of v2, if `golf.caddie.v1` exists and IDB is empty → run mapper, keep the old key read-only for 30 days ("rollback").
3. **Origin move bridge (old host → new domain):** the host repo must ship one last `/golf` release:
   - Banner "Caddie Cam has moved" + **Export my data** (existing JSON backup, also via share sheet) + **Move my data now**.
   - "Move now" = `window.open('https://<new>/import#from=legacy')`; new page posts `ready`; old page `postMessage(stateJSON, NEW_ORIGIN)`; new page checks `event.origin === OLD_ORIGIN`, validates shape, runs mapper, acks; old page shows "Moved ✓". Exact origins only, never `*`.
   - **iOS home-screen PWAs have their own storage container**, so `window.open` may land in Safari without the data. For installed users the reliable path is file export → share sheet → "Import backup" on the new site. Needs device testing (risk R3).
   - Keep the old `/golf` alive ≥ 90 days with the banner; after that, a static page linking to the new domain. `/golf` redirect only after the window closes.
   - Harden import: schema validation (current import trusts any JSON with `shots`/`clubs`, `ui-bag.js:147`), size cap, confirm dialog.

## 6. Data model (canonical)

> `docs/ROADMAP.md` section 3.1 extends this schema with the fields the other plans need (lie, target, carry, accuracy, flight, HoleScore stats, Tee rating, bundle versions).

Sketch, not runnable DDL: `<sync cols>` expands to the syncable columns, and table order/forward FKs (`profiles→courses`, `rounds→games`) are resolved in `supabase/migrations`. Conventions: Postgres `public` schema, snake_case, `uuid` PKs (UUIDv7 from client), `timestamptz`. Distances metres, angles degrees, coordinates WGS84. **Syncable** rows carry `created_at, updated_at, client_updated_at text, deleted bool default false, rev int`. All tables have RLS on. `visibility` enum `vis = ('private','friends','public')`.

```sql
-- Identity
create table profiles (            -- 1:1 auth.users
  id uuid primary key references auth.users on delete cascade,
  handle citext unique not null check (handle ~ '^[a-z0-9_]{3,20}$'),
  display_name text not null, avatar_path text,
  handicap_index numeric(3,1), home_course_id text references courses,
  units text default 'yd', hand text default 'R', skill text default 'average',
  birth_year int,                   -- age gate only; never shown
  default_visibility vis not null default 'private',
  discoverable bool default true,   -- findable by handle search
  settings jsonb default '{}',      -- per-field HLC merge
  created_at, updated_at, client_updated_at, deleted, rev);

-- Courses (shared reference data; written by course pipeline / service role)
create table courses (id text primary key,          -- 'osm:w123' | 'cc:<uuid>' for user-created
  name text, center geography(point), bbox float8[4], country text, source text, osm_version int,
  holes_count int, created_at, updated_at);
create table holes (id uuid primary key, course_id text references courses on delete cascade,
  number int, par int, stroke_index int,             -- SI used by games (section 9)
  tee_point geography(point), pin_point geography(point), green geography(polygon),
  line geography(linestring), length_m numeric, unique(course_id, number));
create table tees (id uuid primary key, course_id text references courses on delete cascade,
  name text, color text, gender text, course_rating numeric(4,1), slope int, par int,
  hole_lengths_m int[], unique(course_id, name, gender));
create table hole_geometry (       -- user corrections, syncable, private to owner by default
  id uuid primary key, owner_id uuid references profiles on delete cascade,
  course_id text references courses, hole_number int,
  kind text check (kind in ('pin','tee','green','fairway','bunker','water','ob','par','si')),
  geom geography, value jsonb, share_with_community bool default false, <sync cols>);

-- Equipment
create table bags (id uuid primary key, owner_id uuid references profiles on delete cascade,
  name text, is_active bool, <sync cols>);
create table clubs (id uuid primary key, owner_id uuid references profiles on delete cascade,
  bag_id uuid references bags, name text, type text, loft numeric, enabled bool,
  sort int, legacy_id text, <sync cols>);

-- Rounds
create table rounds (id uuid primary key, owner_id uuid references profiles on delete cascade,
  course_id text references courses, tee_id uuid references tees, course_name text,  -- denorm for offline/feed
  started_at timestamptz, ended_at timestamptz, status text check (status in ('active','completed','abandoned')),
  holes_played int, visibility vis not null default 'private',
  share_shot_locations bool not null default false,   -- friends see shot map only if true
  game_id uuid references games, mapped bool, weather jsonb,
  strokes int, to_par int, putts int,                  -- denormalised totals for feed, set on completion
  legacy_id text, <sync cols>);
create table hole_scores (id uuid primary key, round_id uuid references rounds on delete cascade,
  owner_id uuid, hole_number int, par int, strokes int, putts int, penalties int,
  fairway text check (fairway in ('hit','left','right','short','long','na')), gir bool,
  up_and_down bool, sand_save bool, notes text, <sync cols>, unique(round_id, hole_number));
create table shots (id uuid primary key, owner_id uuid references profiles on delete cascade,
  round_id uuid references rounds on delete cascade, hole_number int, club_id uuid references clubs,
  source text check (source in ('gps','tracer','manual','launch_monitor')), lie text, swing text,
  shape text, contact text, start_lat float8, start_lng float8, end_lat float8, end_lng float8,
  aim_deg numeric, launch jsonb, measured jsonb, fit jsonb, env jsonb,
  predicted jsonb, raw jsonb, actual jsonb, calib_path text,   -- replay record in Storage
  legacy_id text, <sync cols>);
create table swing_videos (id uuid primary key, owner_id uuid references profiles on delete cascade,
  shot_id uuid references shots on delete cascade, storage_path text, duration_ms int,
  width int, height int, fps numeric, tracer jsonb, visibility vis default 'private', <sync cols>);

-- Social
create table friendships (requester_id uuid references profiles on delete cascade,
  addressee_id uuid references profiles on delete cascade,
  status text check (status in ('pending','accepted','declined','blocked')),
  created_at, updated_at, primary key (requester_id, addressee_id), check (requester_id <> addressee_id));
create table activities (id uuid primary key, actor_id uuid references profiles on delete cascade,
  verb text check (verb in ('round_completed','game_completed','personal_best','club_milestone')),
  object_type text, object_id uuid, visibility vis not null, summary jsonb,  -- snapshot for cards
  created_at timestamptz default now(), deleted bool default false);
create index on activities (actor_id, created_at desc, id desc);
create table likes (activity_id uuid references activities on delete cascade,
  user_id uuid references profiles on delete cascade, created_at, primary key (activity_id, user_id));
create table comments (id uuid primary key, activity_id uuid references activities on delete cascade,
  user_id uuid references profiles on delete cascade, body text check (length(body) <= 500),
  created_at, updated_at, deleted bool);

-- Games
create table games (id uuid primary key, created_by uuid references profiles on delete cascade,
  type text check (type in ('skins','nassau','match')), course_id text, tee_id uuid,
  config jsonb,   -- {net:bool, allowance:1.0, carryover:true, autoPress:2, pressLimit:null, unit:1, scorekeeperOnly:false}
  status text check (status in ('setup','live','final')), join_code text unique, <sync cols>);
create table game_participants (id uuid primary key, game_id uuid references games on delete cascade,
  user_id uuid references profiles,          -- null = guest scored by someone else
  display_name text, team text, handicap_index numeric(3,1), course_handicap int, playing_handicap int,
  round_id uuid references rounds, <sync cols>);
create table game_scores (game_id uuid references games on delete cascade,
  participant_id uuid references game_participants on delete cascade, hole_number int,
  strokes int, entered_by uuid, prev_strokes int, client_updated_at text, updated_at timestamptz,
  primary key (game_id, participant_id, hole_number));
```

Client shapes (IndexedDB) are the same rows in camelCase, e.g.
`Round { id, ownerId, courseId, teeId, courseName, startedAt, endedAt, status, holesPlayed, visibility, shareShotLocations, gameId, strokes, toPar, putts, createdAt, updatedAt, clientUpdatedAt, deleted, rev, _dirty }`.
Course geometry used during play is cached in IDB stores `courses/holes/tees` (not synced up except `hole_geometry`). Legacy `round.hole` (current hole index) and `manualPos` become device-local UI state, not synced.

**RLS sketches**
```sql
create function is_friend(a uuid, b uuid) returns bool language sql stable security definer set search_path='' as $$
  select exists (select 1 from public.friendships f where f.status='accepted'
    and ((f.requester_id=a and f.addressee_id=b) or (f.requester_id=b and f.addressee_id=a))) $$;
create function is_blocked(a uuid, b uuid) returns bool ...;    -- either direction
create function in_same_game(round_owner uuid, g uuid) returns bool ...;

create function can_view(owner uuid, v vis) returns bool language sql stable as $$
  select owner = (select auth.uid())
      or (v = 'public' and not is_blocked(owner, (select auth.uid())))
      or (v = 'friends' and is_friend(owner, (select auth.uid()))) $$;

-- owner-writes everywhere
create policy own_all on rounds for all using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy read_visible on rounds for select using (can_view(owner_id, visibility) or in_same_game(owner_id, game_id));
-- children inherit from parent round
create policy read_scores on hole_scores for select using (exists (select 1 from rounds r where r.id = round_id
  and (can_view(r.owner_id, r.visibility) or in_same_game(r.owner_id, r.game_id))));
create policy read_shots on shots for select using (owner_id = (select auth.uid()) or exists (select 1 from rounds r
  where r.id = round_id and r.share_shot_locations and can_view(r.owner_id, r.visibility)));
create policy read_feed on activities for select using (not deleted and can_view(actor_id, visibility));
create policy fr_rw on friendships for all using ((select auth.uid()) in (requester_id, addressee_id));
  -- insert only as requester with status 'pending'; update to 'accepted' only by addressee (separate policies/trigger)
create policy game_member on game_scores for all using (exists (select 1 from game_participants p
  where p.game_id = game_scores.game_id and p.user_id = (select auth.uid())));
-- profiles: public columns readable by any authenticated user via a view `public_profiles(id, handle, display_name, avatar_path)`; birth_year/settings owner-only.
-- courses/holes/tees: select to anon+authenticated; writes service-role only.
-- storage: bucket 'private' path '<uid>/...' owner-only; read for friends via signed URLs issued by /api.
```
Wrap `auth.uid()` in `(select …)` and index every column used in policies (`owner_id`, `round_id`, `game_id`).

## 7. Feed

- **Fan-out on read** (fine to ~10k MAU, few hundred friends each): RPC `feed(before_ts, before_id, limit 20)` = activities where `actor_id in (me ∪ accepted friends)` and visible, ordered `(created_at desc, id desc)`, keyset pagination. Public non-friend content is not in the home feed (discover tab later).
- **Activity creation:** trigger on `rounds` when `status` → `completed` and `visibility <> 'private'` inserts `round_completed` with `summary = {course_name, strokes, to_par, holes, putts, best_hole, highlight, date}` (no coordinates). Visibility changes on the round update the activity; round delete or set private → activity `deleted=true`.
- Feed item: avatar, name, course, date (day precision; never "playing now"), score, to-par, 2 highlights, recap thumbnail if generated, like/comment counts.
- **Offline:** last 50 feed items cached in IDB; likes/comments queue in the outbox.
- Switch to fan-out-on-write (`feed_items` table filled by trigger) if p95 > 200 ms or friend counts > 1k.
- Abuse: block hides both directions; comments rate-limited (trigger: ≤ 20/min/user); report button writes to `reports` (owner reviews manually).

## 8. Recap card

- **Render client-side** into a `<canvas>` 1080×1350 (4:5 feed) and 1080×1920 (stories); pure `recap.js` builds a draw list from `{round, holeScores, shots, course}` so layout is unit-testable without DOM.
- Content: course + date, score / to-par big, front/back split, putts, FIR/GIR if stats plan provides, 2–3 highlights (best hole vs par, longest drive, longest tracked camera shot), **best shot drawn on a vector hole sketch** (green/fairway/bunker/water polygons + shot line from OSM geometry already parsed by `course.js`), small "© OpenStreetMap contributors" + app wordmark.
- **Why vector, not satellite:** Esri static maps may be used in reports/marketing, but "commercial monetization" needs Esri permission and attribution must sit on the map ([Esri static maps terms](https://doc.esri.com/en/arcgis-online/latest/reference/static-maps.html)); the audit already flags Esri tiles as needing a licence. Mapbox Static Images is per-request billed and requires attribution ([Mapbox static maps](https://docs.mapbox.com/help/dive-deeper/static-maps.md)). Satellite background is an owner decision gated on the course plan's tile licence. Also never draw tiles from the live Leaflet canvas (tainted canvas + licence).
- **Sharing:** build the PNG Blob *before* the tap (on round end), then call `navigator.share({files:[file]})` synchronously in the click handler (iOS needs transient user activation; PR 7 pattern). Check `navigator.canShare({files})` ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/canShare)); fallback to download. Respect privacy: card for a private round is still allowed (user is sharing their own image) but the card never prints coordinates.
- Later: public link `/r/<id>` for `public` rounds with an OG image from a Vercel function.

## 9. Games scoring algorithms (pure module `games.js`)

**Handicap strokes** (WHS-style; label "estimate, not official"):
`CH = round(HI × slope / 113 + (CR − par))`; `PH = round(CH × allowance)`. Match play: lowest PH plays off 0, others get the difference ([WHS Appendix C](https://www.randa.org/roh/appendices/appendix-c)). Strokes on a hole with stroke index `si` for `s` strokes over 18 holes: `floor(s/18) + (si <= s % 18 ? 1 : 0)`. Plus handicaps (`s<0`) give strokes back starting at SI 18 upward. 9-hole games: use SI ranks within the nine (rank odd/even SI). Missing SI (OSM often lacks it) → user enters, or fall back to gross with a warning.
`net(hole) = gross − strokesOn(hole)`.

**Skins** (`config: {net, carryover:true, unit, endOfRound:'split'|'playoff'|'void'}`):
```
pot = 0
for hole in 1..N: pot += unit
  scores = completed net scores; if any participant missing → hole pending (stop; live view shows "waiting")
  best = min(scores); winners = players with best
  if winners.length == 1: award(winner, pot); pot = 0
  else if !carryover: pot = 0          // tie: skin dies
after last hole: pot>0 → split equally | playoff | void
```
Each skin is worth `unit × (players − 1)` in zero-sum points if settled as pay-each.

**Match play** (singles or best-ball teams): per hole compare net (team = min of team members); `status += sign`. Match over when `|status| > holesRemaining` → "3&2"; `|status| == holesRemaining` → "dormie"; after 18 level → "AS" (halved). Conceded holes: `game_scores.strokes = null, conceded=true` (in config log).

**Nassau** = three matches: front (1–9), back (10–18), overall (1–18), each ±`unit`. **Presses:** a press is a new match from the next hole to the end of the current nine (and optionally the overall). Auto-press when a side goes `autoPress` (default 2) down in any live bet, including in a press ("press the press"); manual press allowed for the losing side; `pressLimit` caps count. Represent bets as `[{id, start, end, parentId}]`, recompute all statuses from scores on every change (pure, deterministic, ~O(holes × bets)). Settlement sums all bets.

**Live group scoring:** game creator shares `join_code`/QR; friends join with their account (their own round is linked via `game_participants.round_id`; their `hole_scores` stay the source for their own stats), guests are scored by the creator. Scores flow via `game_scores` + Realtime Broadcast on private channel `game:<id>` (authorized by RLS on `realtime.messages` to participants), with Postgres as the durable store; on reconnect clients refetch `game_scores` and recompute. Offline: entries queue in the outbox; leaderboard shows "pending" badges. Points only; no wagering, payments or payouts in-app (App Store and legal risk).

## 10. Privacy controls & defaults

| Item | Default |
|---|---|
| Round visibility | **private**; per-round picker `private / friends / public` at round end; account default in settings |
| Shot locations on shared rounds | off (`share_shot_locations=false`); friends see scores, not where you stood |
| Feed timing | posted at round completion, date only; no "now playing" |
| Live location / live following | **never** without per-round explicit opt-in, friends-only, auto-off at round end or after 6 h, visible indicator while on; ephemeral Broadcast, not stored |
| Profile discoverability | handle search on; no contact upload; block hides everything both ways |
| Public profiles for minors | not allowed: users under 18 capped at `friends` |
| Swing videos | private unless explicitly shared |

- **Location is sensitive:** CPRA treats precise geolocation (within 1,850 ft) as sensitive personal information ([CPPA](https://cppa.ca.gov/pdf/personal_information.pdf), [IAPP](https://iapp.org/news/a/new-categories-new-rights-the-cpras-opt-out-provision-for-sensitive-data)). Use only to provide the service, never sell/share for ads; say so in the privacy notice. Also route third-party lookups (weather) through a Vercel proxy with coords rounded to ~1 km so providers don't get precise fixes (coordinate with course plan).
- **Data export (GDPR Art. 20 portability, CCPA right to know):** Settings → "Download my data" = JSON (all tables I own + my comments/likes) + media links; client-assembled from IDB + server pull, also `/api/export` for completeness. https://gdpr-info.eu/art-20-gdpr/
- **Deletion (GDPR Art. 17, CCPA deletion, App Store 5.1.1(v)):** section 4 flow, completes immediately for DB, storage purge ≤ 30 days (backups roll off), confirmation shown.
- **Minors:** age gate at sign-up (birth year). Under 13: no account (local-only use is fine), since COPPA (amended rule published 2025-04-22) governs collection from under-13s ([Federal Register](https://www.federalregister.gov/documents/2025/04/22/2025-05904/childrens-online-privacy-protection-rule)). EU users under the national digital-consent age (13–16): no account in v1.
- Privacy notice + in-app explainer before first share; legal review by owner before public launch.

## 11. Edge/API functions (Vercel `/api`, no build of the static app)

`config` (public config), `delete-account`, `export`, `apple-rotate` (optional scheduled secret rotation), `weather` proxy (if adopted), later `og/round/[id]`. All verify the Supabase JWT and use the secret key only server-side.

## 12. P2 deferral notes (Pro)

- **Friends' swing videos:** record clip on device (already have `MediaRecorder` export), transcode to ≤720p H.264 before upload (WebCodecs where available), upload with resumable TUS to Supabase Storage bucket `videos/<uid>/` or Cloudflare Stream (better adaptive playback; cost table in section 3). Tracer stored as `swing_videos.tracer` jsonb (obs + fitted flight) so the overlay re-renders client-side at any resolution rather than burned-in. Retention policy (e.g. 1 year or N clips) needed for cost.
- **Live round following:** Realtime Broadcast `follow:<round_id>`; publishes hole scores and (opt-in only) coarse position per hole, not GPS stream. Presence counts as connections: 500 included on Pro, then $10 / 1,000.
- Push notifications (Web Push on installed iOS PWA only; Capacitor for reliability) for friend requests, game invites, likes.

## 13. Risks

| # | Risk | Mitigation |
|---|---|---|
| R1 | Data loss in origin move (users never open old site, iOS PWA storage isolation) | Ship bridge release in host repo ASAP, keep old site 90 days, prominent export, test on real iPhone installed PWA |
| R2 | Sync bugs corrupt data (clock skew, lost updates, double apply) | HLC not wall clock, idempotent upserts, pure merge module with property tests, keep legacy key 30 days, server-side backups (Pro daily) |
| R3 | RLS mistake leaks private rounds/locations | Policy tests in CI (pgTAP), "RLS enabled on every table" check, shot locations off by default, review every policy PR |
| R4 | Supabase Free pausing / limits in beta | Pro ($25) before inviting non-developers |
| R5 | Apple secret rotation lapses → sign-in outage every 6 months | Scheduled function or calendar reminder; OTP email always available as fallback |
| R6 | Scope creep: games + realtime are large | Ship games scoring offline-first on one device first (scorekeeper mode), realtime second |
| R7 | Map imagery licence on shared cards | Vector hole sketch only until a licence exists |
| R8 | Gambling perception (skins/Nassau) | Points only, no payments, wording "points" |
| R9 | Monolithic `S` + innerHTML UI makes repo facade invasive | `repo.js` facade keeps `S` as a read model; migrate modules one at a time |
| R10 | Stroke index missing from OSM → wrong net games | Require SI entry per hole when games are net; cache as `hole_geometry kind='si'` |

## 14. Test plan

- **Unit (node --test, fast, no network):**
  - `games.test.mjs`: strokes allocation (s=0, 7, 18, 20, −2; 9-hole), skins (unique win, carry 3 holes then win, no-carry tie, end-of-round split), match play (closing 3&2, dormie, AS, conceded hole), Nassau (front/back/overall settlement, auto-press at 2 down, press-the-press, press limit, presses ending at the nine), team best-ball.
  - `sync-merge.test.mjs`: HLC ordering incl. skewed clocks; LWW per row; per-field settings merge; tombstone beats older edit, loses to newer; outbox coalescing; idempotent re-pull with overlap window; game score conflict surfaces `prev_strokes`. Fake server in memory with randomized interleavings (property-style, seeded).
  - `migrate-v1.test.mjs`: fixtures from real v1 backups (anonymised) → v2 rows; id remap integrity (every shot's club/round exists); thumbnails to blobs; idempotent re-run; malformed import rejected.
  - `recap.test.mjs`: draw-list layout for 9/18 holes, missing geometry fallback, no coordinates in text.
- **RLS (pgTAP via `supabase test db` against local `supabase start` in Docker; CI job):** for each table and visibility × relationship (owner, friend, pending, blocked, stranger, anon, game member): select/insert/update/delete expectations; shots hidden unless `share_shot_locations`; private round never in `feed()`; friend cannot accept own request; minors can't set public. Fallback when Docker unavailable: mocked policy tests on the SQL `can_view` function only.
- **Integration (optional Playwright, dev Supabase project):** sign-in OTP (test inbox), offline round → reconnect → appears on second device; game with two browser contexts live-updating.
- **Manual device checklist:** iOS installed PWA migration, share sheet on iOS/Android, account deletion end to end incl. Apple revoke.

## 15. Milestones

| M | Deliverable | Depends on | Size |
|---|---|---|---|
| M0 | New repo + Vercel; IDB store + `repo.js` facade; `migrate-v1`; origin bridge release in host repo; schema v2 locally; **no backend yet** | repo move | M |
| M1 | Supabase dev/prod projects, SQL migrations (`supabase/migrations`), RLS + pgTAP; `/api/config`; auth (OTP + Apple + Google); push/pull sync for own data; delete account; export | M0 | L |
| M2 | Profiles/handles, friends (requests, invite link/QR, block), activity trigger, feed + likes/comments, privacy settings UI | M1 | M |
| M3 | Recap card (vector sketch) + share; optional public link | M0 (local), M2 for feed thumb | S |
| M4 | `games.js` + single-device scorekeeper mode; then multi-device live scoring via Realtime | M1 (+M2 for inviting friends) | L |
| M5 | P2: video upload/playback, live following, push | M2, M4, owner cost decision | L |

## 16. Owner decisions needed

1. Approve **Supabase** (Pro $25/mo at launch; ~$30–75/mo at 10k MAU; P2 video +$100–250/mo).
2. Sign-in set: email OTP + Apple + Google (recommended), or OTP + Apple only.
3. Origin move: approve bridge release in the host repo and a 90-day sunset of `/golf`.
4. Defaults: private rounds, shot locations hidden, no "playing now" (recommended).
5. Minimum age: 13 (US) / no EU under-16 accounts in v1, and under-18 capped at friends visibility.
6. Recap card map style: vector sketch now; paid satellite only after tile licence decision.
7. Games stakes: points only (recommended).
8. P2 video host: Supabase Storage vs Cloudflare Stream; retention limit.

Sources: Supabase pricing https://supabase.com/pricing.md · pausing https://supabase.com/docs/guides/platform/free-project-pausing · API keys https://supabase.com/docs/guides/api/api-keys · Realtime authorization https://supabase.com/docs/guides/realtime/authorization · passkeys https://supabase.com/docs/guides/auth/passkeys · Apple login https://supabase.com/docs/guides/auth/social-login/auth-apple · Firebase pricing https://firebase.google.com/pricing · Neon pricing https://neon.com/pricing · Apple App Review Guidelines (4.8, 5.1.1) https://developer.apple.com/app-store/review/guidelines/ · account deletion https://developer.apple.com/help/app-review/guideline-reference/5-1-1-account-deletion · Esri static maps https://doc.esri.com/en/arcgis-online/latest/reference/static-maps.html · Mapbox static maps https://docs.mapbox.com/help/dive-deeper/static-maps.md · Cloudflare Stream pricing https://developers.cloudflare.com/stream/pricing/ · WHS Appendix C https://www.randa.org/roh/appendices/appendix-c · MDN canShare https://developer.mozilla.org/en-US/docs/Web/API/Navigator/canShare · CPRA sensitive PI https://cppa.ca.gov/pdf/personal_information.pdf · GDPR Art. 20 https://gdpr-info.eu/art-20-gdpr/ · COPPA 2025 rule https://www.federalregister.gov/documents/2025/04/22/2025-05904/childrens-online-privacy-protection-rule · Nassau/presses https://www.golfdigest.com/story/how-to-play-a-nassau-golf-gambling-game · Skins https://www.golfdigest.com/story/how-to-play-skins-golf-betting-games-explained
