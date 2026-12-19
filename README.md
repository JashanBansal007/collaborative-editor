# Ledger — a real-time collaborative editor

Two people, one document, no "refresh to see my changes". Open the link in a second
tab, type, and both cursors move. Edits made while the network is down merge when it
comes back instead of one side winning. Every edit is durable in Postgres, and any
earlier version can be restored.

Live demo: **https://collaborative-editor-t5xg.onrender.com** — open the same document link in a
second tab and both cursors appear. It runs on a free instance, so the first load after a quiet
period takes about half a minute to wake.

![Two tabs in the same document: both people listed, and the second client's cursor mid-line](docs/two-clients.png)

## Why this project

Almost every portfolio has a CRUD app. Very few have something where two writers
touch the same text at the same time and nothing is lost, because that is the part
that is genuinely hard: ordering, conflicts, reconnection, and persistence without
corruption. This is that part, built small enough to read in one sitting.

## How it works

```
 browser A ─┐                          ┌─ Y.Doc (in memory, per room)
            ├── ws /ws/<slug>?gen=N ───┤
 browser B ─┘   Yjs sync + awareness   └─ append-only update log → Postgres
                                            ↓ every 60s or 200 updates
                                          compacted snapshot
```

**Conflict-free editing.** The document is a Yjs CRDT. Clients exchange *state
vectors*, not text: each side sends what the other is missing, so two people typing
at once produce a merged document rather than a conflict dialog. The server never
resolves anything by "last write wins" because there is nothing to resolve.

**The server speaks the protocol by hand.** `server/src/ws/room.ts` implements sync
step 1, sync step 2, updates and awareness using `y-protocols` primitives, rather
than pulling in a ready-made server. It is about 300 lines and it is the part of the
project worth reading.

**Persistence is an append-only log, not a blob.** Every Yjs update is appended to
`document_updates` with a sequence number. Rebuilding a document means: load the
newest snapshot, replay the updates written after it. A crash mid-write loses at most
the last few hundred milliseconds, and no single write can corrupt the document,
because no write ever overwrites existing state.

**Compaction bounds the log.** Every 60 seconds (or every 200 updates) the room
encodes its full state into `document_snapshots` and deletes the updates it covers.
Writes are flushed on a 150 ms timer, so durability does not wait for compaction.

**Presence.** Names, colours and live cursors ride the Yjs awareness protocol. The
server relays awareness updates and, when a socket drops, removes that client's
state, which is what makes a ghost cursor disappear.

**Rooms are evicted when idle.** A room lives in memory while someone is connected
and is closed 30 seconds after the last socket leaves, flushing first. Memory stays
bounded and the database stays the source of truth.

## Version history and restore

`POST /api/docs/:slug/snapshot` writes a labelled snapshot. `POST
/api/docs/:slug/restore/:versionId` puts the document back to one.

Restore is the one place where the obvious approach is wrong, and it is worth being
explicit about. Yjs has no operation for "delete everything that happened after
version N": a state-vector diff only describes what a peer is missing, not what it
has in excess. So a restore swaps the live document for one rebuilt from the
snapshot, and every connected client is closed with code `4001` and rebuilds from
the server.

That raises the second problem: a client that reconnects with its old copy would
push the "deleted" content straight back in. Documents therefore carry a
`generation` counter, bumped on every restore. A client must present the current
generation when it opens a socket; a stale one is refused and resyncs from scratch.
`gen` travels as a query parameter and the counter lives in `documents.generation`.

## Running it

Requires Node 20 or newer. Nothing else.

```bash
git clone <this repo> && cd collaborative-editor
npm run install:all
npm run build
npm start          # http://localhost:8080
```

With no `DATABASE_URL` set, the server starts **Postgres inside its own process**
(PGlite, Postgres compiled to WebAssembly, served over the Postgres wire protocol on
a loopback port). Same driver, same SQL, no external service. Data lands in
`/tmp/collab-editor-pg` and does not survive a machine rebuild.

For real persistence, point it at any Postgres:

```bash
DATABASE_URL=postgres://user:pass@host:5432/db npm start
```

Migrations run on boot. Other settings: `PORT`, `STATIC_DIR` (the built front end),
`FLUSH_INTERVAL_MS`, `COMPACTION_INTERVAL_MS`, `COMPACTION_UPDATE_THRESHOLD`,
`ROOM_IDLE_EVICT_MS`, `PG_POOL_MAX`.

Development, two terminals:

```bash
npm run dev:server            # tsx watch, port 8080
npm run dev:web               # next dev, port 3000, proxies to 8080
```

## Tests

```bash
npm test
```

Five tests run against a real socket and a real Postgres (PGlite over the wire
protocol, so no Docker and no service to install):

1. the API answers and returns document metadata;
2. an edit on one client reaches a second client;
3. an edit made while disconnected merges with an edit made while connected, and both
   clients end up with byte-identical text;
4. after closing everything, the document rebuilds from Postgres with the expected
   content;
5. restoring a snapshot puts the content back and a fresh client sees the restored
   version.

The tests speak the wire protocol directly instead of using the `y-websocket` client,
so a failure means the server is wrong, not that a client library changed.

## What this does not do

- **No authentication or per-document permissions.** Anyone with the link can edit.
  That is a deliberate scope decision for a demo, and it is the first thing to add
  for real use.
- **No horizontal scale-out.** One process owns each room; two instances would each
  hold their own copy. The fix is a pub/sub fan-out (Redis or Postgres `LISTEN`) plus
  a sticky room-to-instance map. Not needed at one instance, wrong to ignore at two.
- **No offline persistence in the browser.** If you close the tab before your last
  edit reaches the server, that edit is gone. `y-indexeddb` would fix it.
- **Restore is disruptive.** Everyone in the document is briefly disconnected while
  they rebuild. Correct, but not gentle.
- **Free hosting sleeps.** The demo instance spins down when idle and takes about
  half a minute to wake.
- **The demo's database is inside the process.** On the free instance Postgres runs
  in-process with no disk that survives a restart, so a redeploy starts empty. Set
  `DATABASE_URL` to a real Postgres and the same code persists properly.

## Layout

```
server/src
  ws/room.ts        the Yjs sync protocol, awareness, persistence, restore
  ws/manager.ts     one room per slug, idle eviction
  http/api.ts       documents, snapshots, restore
  repository.ts     SQL for documents, updates, snapshots
  embedded-db.ts    demo mode: Postgres inside the process
web/
  components/       editor (TipTap + Yjs), presence, versions, toolbar
  lib/              websocket session, identity, API client
```
