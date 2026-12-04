# Meeting Notes: Implementation Plan

**Status:** Planned (no code written yet)
**Story:** [`story.md`](./story.md)
**Progress:** [`progress.md`](./progress.md)
**Team:** 4 members: **A** (Audio), **B** (Streaming), **C** (Notes backend), **D** (UI and demo). Replace the letters with names in the table in section 3.

Paths: `src/` = project root source folder. Items marked **[verify]** need a check when you reach them (usually because they depend on the speech provider our credits cover).

---

## 0. Scope and order

| Phase | Goal | Who | Exit check |
|---|---|---|---|
| P0 | Kickoff: agree contracts (section 2), create repo, folders, deploy a hello-world to the hosted environment | all | Types file merged, everyone can run the app |
| P1 | **Spikes** (the risky parts, in parallel) | A, B, C, D | Each spike works alone with fake data (section 5) |
| P2 | **Integration 1:** mic to live text on screen | A + B + D | Speak, see words, lag log under 2 s |
| P3 | Tab capture, speaker labels, Stop to notes to link | A, B, C, D | Full demo path works once, end to end |
| P4 | Polish, persistence, replay mode, first stretch goals | all | Acceptance criteria 1 to 11 pass |
| P5 | Rehearsal on the stage laptop, bug-only | all | Acceptance 12 and 13 pass, backup notes link ready |

**Rule:** no stretch goal starts before the P3 exit check passes.

**Dependency that matters most:** D needs B's transcript data to render real lines, and B needs A's audio chunks. Until then each person uses the fake sources in section 5, so nobody waits.

---

## 1. Architecture

### 1.1 Big picture

```
                         BROWSER (Next.js client, Chrome / Edge)
 ┌─────────────────────────────────────────────────────────────────────────┐
 │                                                                         │
 │  [Mic: getUserMedia]      [Tab: getDisplayMedia (video:true, audio)]    │
 │          │                              │                               │
 │          └──────────────┬───────────────┘        (A: lib/audio)         │
 │                         ▼                                               │
 │            AudioContext -> AudioWorklet                                 │
 │            downsample 48k->16k, float->PCM16, ~200 ms chunks            │
 │            one stream PER source (mic / tab)                            │
 │                         │  AudioChunk { source, pcm16, capturedAtMs }   │
 │                         ▼                                               │
 │            SttProvider adapter  <-- short-lived token --+  (B: lib/stt)  │
 │            WebSocket to speech service                  |               │
 │                         │ interim / final results       |               │
 │                         ▼                               |               │
 │            Transcript engine (B: lib/transcript)        |               │
 │            merge interim->final, speaker labels,        |               │
 │            timestamps, lag log, save to IndexedDB       |               │
 │                         │ TranscriptLine[]              |               │
 │                         ▼                               |               │
 │            React UI (D: components, app/record)         |               │
 │            live transcript, rename speaker, highlight   |               │
 │                         │ on Stop                       |               │
 └─────────────────────────┼───────────────────────────────┼───────────────┘
                           │ POST transcript               │ GET token
                           ▼                               │
                   SERVER (Next.js route handlers, C)      │
        ┌──────────────────────────────────────────────────┴───┐
        │ /api/stt-token   mints short-lived provider token  (B)│
        │ /api/meetings    create meeting, store transcript  (C)│
        │ /api/meetings/[id]/summarize -> LLM (JSON schema) (C) │
        │ /n/[id]          server-rendered read-only notes   (C)│
        │ /api/webhooks    stretch: Jira / Azure DevOps      (C)│
        └─────────────┬─────────────────────────┬──────────────┘
                      ▼                         ▼
                 Database / KV              LLM service
              (meetings, notes)       (summary, decisions, actions)
```

### 1.2 Data flow of one spoken sentence

1. The browser gives the mic as 48,000 numbers per second. The AudioWorklet downsamples to 16 kHz, converts to 16-bit integers, and emits a chunk about every 200 ms.
2. Each chunk is tagged with its source (`mic` or `tab`) and the time it was captured, then sent over an open WebSocket to the speech service.
3. The service replies with **interim** results (a guess, may change) and **final** results (locked in), including a speaker id when diarization is on.
4. The transcript engine replaces the grey interim line with the final one, assigns the display speaker and timestamp, writes to IndexedDB, and logs the lag.
5. On Stop, the full transcript is posted to the server. The server calls the LLM with a strict JSON schema, stores the result under a random ID, and returns the link.
6. `/n/[id]` renders on the server with no edit controls. Anyone with the link can read it.

### 1.3 Key decisions

| Decision | Choice | Why |
|---|---|---|
| Live audio path | `AudioWorklet` to raw PCM16 at 16 kHz | Most streaming speech services do not accept `MediaRecorder` webm/opus |
| `MediaRecorder` | Optional, in parallel, only to save an audio file | Not for the live path |
| STT connection | Browser connects **directly** to the provider with a short-lived token from our server | No WebSocket relay to build, and the real key never reaches the browser **[verify provider supports it]** |
| Fallback if the provider cannot do browser tokens | Thin WebSocket relay route owned by B | Adds backend work, so only if needed |
| Speaker labels, two sources | Source is the label: mic is "You", tab is "Remote" | Reliable, no AI needed |
| Speaker labels, one shared mic | Provider streaming diarization | Required by the stage demo |
| STT provider | Behind an `SttProvider` interface | Swap providers without touching UI or capture code |
| Summary | One LLM call, strict JSON schema, validate, retry once | Keeps the notes page predictable |
| Ask-past-meetings (stretch) | Full transcript in the LLM context, no RAG | Meetings fit in context |
| Persistence in browser | IndexedDB, written as lines arrive | Survives refresh and tab crash |
| Share links | `nanoid` (21 characters) | Unguessable |
| Notes page | Server-rendered `/n/[id]`, no client edit code | Read-only by construction |

### 1.4 Suggested stack

* **Framework:** Next.js (App Router) with TypeScript, one repo, deployed to the hosted demo environment.
* **Browser APIs:** Web Audio `AudioWorklet`, `getUserMedia`, `getDisplayMedia`, IndexedDB.
* **STT:** the provider our on-site credits cover (Azure Speech, Deepgram, AssemblyAI, or self-hosted Whisper) **[verify]**.
* **LLM:** the model our credits cover, called from a server route only.
* **Storage:** Supabase/Postgres or a KV store, whichever the hosted environment makes easiest **[verify]**.

---

## 2. Shared contracts (agree in P0, then freeze)

These live in `src/types/shared.ts`. Changing them needs all four members to agree.

```ts
export type AudioSource = "mic" | "tab";

// A -> B
export interface AudioChunk {
  source: AudioSource;
  pcm16: Int16Array;        // 16 kHz mono
  capturedAtMs: number;     // performance.now() style clock, same origin for all sources
}

// B -> D
export interface TranscriptLine {
  id: string;
  source: AudioSource;
  speaker: string;          // display name: "You", "Remote", "Speaker 1", or a renamed name
  startMs: number;          // ms from recording start
  endMs: number;
  text: string;
  isFinal: boolean;         // false = interim (render grey)
  lagMs?: number;           // render time minus capture time, dev log only
}

// B: provider adapter (swap providers behind this)
export interface SttProvider {
  connect(opts: { token: string; language?: string; diarize: boolean }): Promise<void>;
  sendAudio(chunk: AudioChunk): void;
  onResult(cb: (r: SttResult) => void): void;
  onError(cb: (e: Error) => void): void;
  close(): Promise<void>;
}

// C: what the LLM must return (validated on the server)
export interface MeetingNotes {
  summary: string;
  decisions: { text: string; timestampMs: number }[];
  actionItems: { task: string; owner: string | null; due: string | null; timestampMs: number }[];
}

// D <-> C: highlights (stretch S1)
export interface Highlight { id: string; timestampMs: number; label?: string }
```

### API surface

| Route | Owner | Purpose |
|---|---|---|
| `POST /api/stt-token` | B | Returns a short-lived provider token and region |
| `POST /api/meetings` | C | Body: transcript, highlights, duration. Returns `{ id }` |
| `POST /api/meetings/[id]/summarize` | C | Runs the LLM, stores notes, returns `MeetingNotes` |
| `GET /n/[id]` | C | Server-rendered read-only notes page (D supplies styling) |
| `POST /api/meetings/[id]/ask` | C | Stretch S3 |
| `POST /api/webhooks/action-items` | C | Stretch S2 |

---

## 3. Folder ownership and who does what

```
src/
├── types/shared.ts              all (frozen contracts)
├── lib/
│   ├── audio/                   A   capture, worklet, resample, replay source
│   ├── stt/                     B   provider adapter, token client
│   ├── transcript/              B   merge, speaker labels, lag log, IndexedDB
│   ├── notes/                   C   LLM prompt, schema, validation
│   └── storage/                 C   database access, nanoid
├── app/
│   ├── page.tsx                 D   landing: one big Record button
│   ├── record/                  D   recording screen
│   ├── n/[id]/                  C   notes page data (D reviews styling)
│   └── api/
│       ├── stt-token/           B
│       └── meetings/            C
├── components/                  D   transcript view, controls, banners
└── fixtures/                    all fake data for spikes (section 5)
```

| Letter | Name | Role |
|---|---|---|
| A |  | Audio capture (Stage 1) |
| B |  | Streaming and speaker labels (Stages 2 and 3) |
| C |  | Notes, storage, sharing (Stage 4) |
| D |  | UI, integration, demo and QA |

---

## 4. Task split

Size: S under 1 hour, M a few hours, L most of a day. "Done when" is how you prove it.

### 4.1 Member A: Audio capture (Stage 1)

| # | Task | Size | Depends on | Done when |
|---|---|---|---|---|
| A1 | **Spike:** mic into an `AudioWorklet`; log `sampleRate`, samples per block, ms per block. Write your prediction first | S | P0 | Console shows the three numbers and they match or you can explain the gap |
| A2 | Resample 48k to 16k and convert float to PCM16 inside the worklet; emit chunks of about 200 ms | M | A1 | Unit test: known sine wave in gives correct length and range out |
| A3 | `startCapture(sources)` returns a stream of `AudioChunk` per source, plus `stop()` | M | A2 | Chunks arrive with correct `source` and increasing `capturedAtMs` |
| A4 | Tab capture via `getDisplayMedia({ video: true, audio: true })`; if zero audio tracks, throw a typed error (`TAB_AUDIO_NOT_SHARED`) | M | A3 | Unticking "Share tab audio" gives the error, ticking it gives chunks |
| A5 | Handle permission denied, stream ended by the user ("Stop sharing" bar), device change | M | A3, A4 | Each case emits a typed error, no crash, capture cleans up |
| A6 | Echo: request `echoCancellation`, `noiseSuppression`; document the headphones advice | S | A3 | Test with speakers: the mic does not re-transcribe the tab |
| A7 | **Replay source:** same `AudioChunk` interface, fed from the provided sample audio file at real-time pace | M | A2 | Pipeline cannot tell replay from live; D has a "Replay sample" switch |
| A8 | Optional: parallel `MediaRecorder` to keep the audio file | S | A3 | File downloads and plays |
| A9 | Verify on desktop Chrome **and** Edge | S | A4 | Both pass the A4 and A5 checks |

### 4.2 Member B: Streaming and speaker labels (Stages 2 and 3)

| # | Task | Size | Depends on | Done when |
|---|---|---|---|---|
| B1 | **Decide the provider** with the team once credits are known; answer open questions 1 to 3 | S | P0 | Provider, token method and diarization support written in `progress.md` |
| B2 | `POST /api/stt-token`: mint a short-lived token on the server, never expose the real key | S | B1 | Browser gets a token that expires; key is absent from client bundle |
| B3 | **Spike:** send a prerecorded PCM file to the provider over WebSocket and print interim and final text | M | B1, B2 | Words print in the console |
| B4 | `SttProvider` adapter for the chosen provider, one connection per source | M | B3 | Same interface regardless of provider; fake provider exists for tests |
| B5 | Transcript engine: merge interim to final in place, keep order, assign `id`, `startMs`, `endMs` | M | B4 | Unit test: interim, interim, final yields one line with the final text |
| B6 | Two-source labels: mic is "You", tab is "Remote" | S | B5, A4 | Both sources show distinct labels with no diarization |
| B7 | **Diarization** for the single-mic case: enable provider diarization, map provider speaker ids to "Speaker 1", "Speaker 2" | L | B5 | 2-minute two-person test labels most lines correctly |
| B8 | Rename speaker: one call updates every line of that speaker | S | B7 | UI rename updates all past and future lines |
| B9 | **Lag log:** `lagMs = renderTime - capturedAtMs` per line, summary in the dev console (median, p95) | S | B5 | Median under 2 s with the sample audio |
| B10 | Reconnect on drop with backoff; no lost audio shorter than a few seconds | M | B4 | Kill the network for 5 s, transcript resumes |
| B11 | IndexedDB persistence as lines finalize; restore after refresh | M | B5 | Refresh mid-meeting, lines are still there |
| B12 | Stretch S4: language selector wired to the provider language flag | S | B4 | One non-English sample transcribes |

### 4.3 Member C: Notes, storage and sharing (Stage 4)

| # | Task | Size | Depends on | Done when |
|---|---|---|---|---|
| C1 | Database and schema: `meetings` (id, transcript, notes, createdAt) | S | P0 | Row can be written and read from the hosted environment |
| C2 | `POST /api/meetings`: validate body, create `nanoid(21)` id, store transcript | S | C1 | Returns `{ id }`; invalid body gets a 400 |
| C3 | LLM prompt plus strict JSON schema for `MeetingNotes`; validate output; **retry once** on parse failure | M | P0 | Test with `fixtures/transcript.json`: valid notes, every action item has a timestamp |
| C4 | `POST /api/meetings/[id]/summarize`; fallback to a transcript-only page if the retry also fails | M | C2, C3 | Bad LLM output never shows a broken page |
| C5 | `GET /n/[id]` server-rendered, read-only: summary, decisions, action items, full transcript with timestamps | M | C4 | Opens in a private window, no edit controls, no login |
| C6 | Timestamps in notes link to transcript lines (click to jump) | S | C5 | Clicking an action item scrolls to its line |
| C7 | **Stop-to-notes time:** log it and optimize (single LLM call, streaming off if slower, small prompt) | M | C4 | Under 10 s for a 5-minute meeting |
| C8 | Stretch S2: webhook that POSTs each action item to a configured Jira or Azure DevOps URL | M | C4 | Test endpoint receives one POST per item |
| C9 | Stretch S3: `/ask` route plus a small chat box on the notes page (full transcript in context) | M | C5 | "What did we decide on pricing?" answers from the transcript |
| C10 | Pre-generate one finished notes link as the demo backup | S | C5 | Link saved in `progress.md` |

### 4.4 Member D: UI, integration, demo and QA

| # | Task | Size | Depends on | Done when |
|---|---|---|---|---|
| D1 | Create repo, Next.js app, folders from section 3, shared types, deploy hello-world | M | none | All four members run the app locally and see the deployed page |
| D2 | `fixtures/`: fake `TranscriptLine[]` stream (interim then final, two speakers) and a sample `MeetingNotes` | S | D1 | Anyone can render the UI without audio or LLM |
| D3 | Landing page: one Record button, source choice (Mic / Mic plus Tab), browser-support notice for non-Chromium | M | D1 | Opens the record screen with the chosen sources |
| D4 | Record screen: live transcript view, grey interim, auto-scroll, speaker colors, timestamps, Stop button | L | D2 | Fake stream renders smoothly with no jumping |
| D5 | Clear states and errors: permission denied, tab audio not shared, connection lost and reconnecting, recording indicator | M | D4, A5 | Each typed error from A and B has a readable message |
| D6 | Rename-speaker UI | S | D4, B8 | Click a name, type, every line updates |
| D7 | **Integration 1:** wire A to B to D with the real pipeline | M | A3, B5, D4 | Mic speech appears live (P2 exit check) |
| D8 | **Integration 2:** Stop leads to a "Generating notes" state, then the link and copy button | M | C4, D7 | Stop to link works end to end (P3 exit check) |
| D9 | Style the notes page (works with C5) | M | C5 | Clean on a laptop projector and on a phone |
| D10 | Stretch S1: Highlight button stores `timestampMs`; shown on the notes page with click-to-jump | S | D8, C6 | Highlight during a call, jump to it later |
| D11 | "Replay sample" switch in the UI using A7 | S | A7, D7 | One click runs the sample audio through everything |
| D12 | **Demo QA:** test on the stage laptop and browser profile, Chrome and Edge, headphones, wifi off and replay mode | M | P3 | Written checklist passes; failures logged in `progress.md` |
| D13 | Rehearsal script (who speaks, what is said, what is clicked) and the backup tab | S | D12, C10 | Two full rehearsals with a timer, under 90 seconds |

### 4.5 Workload balance

| Member | Heaviest risk | Helps others when free |
|---|---|---|
| A | Tab audio quirks, Edge parity | Takes B9 (lag log) and B12 |
| B | Diarization quality (B7), provider surprises | Takes help from A on B10 |
| C | LLM output quality, Stop-to-notes speed | Takes D9 styling and D12 QA |
| D | Integration glue | Takes A7 and the C6 jump-links when A and C finish early |

---

## 5. Working in parallel before the pieces exist

| Who needs | Until it exists, use |
|---|---|
| D needs B's lines | `fixtures/transcriptStream.ts` (D2) |
| B needs A's chunks | `fixtures/sample.pcm` read in 200 ms slices |
| C needs B's transcript | `fixtures/transcript.json` (a 5-minute fake meeting) |
| D needs C's notes | `fixtures/notes.json` |
| Anyone needs the STT provider | The fake provider from B4 |

Every fixture matches the shared types, so swapping in the real piece changes no code in the consumer.

---

## 6. Integration checkpoints

| Checkpoint | Who | What to check | Pass means |
|---|---|---|---|
| CP1 end of P1 | all | Each spike runs on its own with fixtures | Nobody is blocked |
| CP2 end of P2 | A, B, D | Real mic to live text, lag log | Median lag under 2 s |
| CP3 end of P3 | all | Full path: Record, speak, Stop, link, open in private window | Acceptance 1 to 9 |
| CP4 end of P4 | all | Persistence, replay mode, Edge, stretch goals that fit | Acceptance 1 to 11 |
| CP5 P5 | all | Stage laptop rehearsal | Acceptance 12 and 13 |

At each checkpoint: update `progress.md`, merge everything, and fix integration bugs before anyone starts new work.

---

## 7. Demo plan

* **Flow:** open the link, click Record, two people talk, click Stop, open the notes link. Three clicks.
* **Show the Stop-to-notes time** on screen. It proves "before my next meeting starts".
* **Backup 1:** Replay-sample mode (A7, D11) if the mic or wifi fails.
* **Backup 2:** A pre-generated notes link in a spare tab (C10).
* **Backup 3:** A screen recording of one full successful run.
* **Headphones** for the tab-audio case to avoid echo.
* **Two rehearsals** on the stage laptop, with a timer, before the jury.

---

## 8. Risks and fallbacks

| Risk | Fallback | Owner |
|---|---|---|
| Provider cannot issue browser tokens | Thin WebSocket relay route | B |
| Diarization is weak in the first seconds | Rename-speaker UI, plus a short intro line so voices are labeled early | B, D |
| Chrome prompt confuses the presenter | Practice the exact clicks, pick the tab in the prompt, tick "Share tab audio" | D |
| Lag over 2 s | Smaller chunks, nearer region, render interim immediately; use the lag log to find the slow stop | A, B |
| LLM returns invalid JSON | Retry once, then transcript-only page | C |
| Slow Stop-to-notes | Trim the prompt, one call, closer region | C |
| Edge differs from Chrome | Test both from A9; fix before P4 ends | A |
| Teammate blocked or ill | Section 4.5 shows who can take which task | all |

---

## 9. Open questions

| # | Question | Owner | Status |
|---|---|---|---|
| 1 | Which STT provider do the on-site credits cover (Azure, Deepgram, AssemblyAI, Whisper)? | B | Open |
| 2 | Does it support browser connections with a short-lived token? If not, we build the relay | B | Open |
| 3 | Does it do streaming diarization, and in which languages? | B | Open |
| 4 | Which LLM and which region do the credits cover? | C | Open |
| 5 | What storage does the hosted demo environment offer (Postgres, KV, none)? | C | Open |
| 6 | Where is the provided sample meeting audio, and in what format? | A | Open |
| 7 | How long is the hackathon, and when is the demo slot? This sets phase lengths | all | Open |
| 8 | Which stretch goals does the team actually want? Default order: S1, S2, S3, S4 | all | Open |
