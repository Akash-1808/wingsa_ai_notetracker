# Meeting Notes: Live Transcription and Shareable Notes

> **Event:** Escape Velocity hackathon | **Track:** Browser meeting-notes app
> **Team:** 4 members (see [`implementation-plan.md`](./implementation-plan.md) for who owns what)
> **Progress tracker:** [`progress.md`](./progress.md)
> **Format of this file:** same as the ZEL-454 story. Read this first, then the plan.

---

## Overview

A browser app that records from the microphone or a shared meeting tab, streams a live transcript, and produces shareable notes the moment the call ends. No install.

---

## User Story

**As** a team lead on back-to-back calls,
**I want** to open a link, hit record, and get clean notes I can share before my next meeting starts,
**so that** I never have to write notes by hand or chase people for action items.

The whole product is three clicks: **open, Record, Stop.**

---

## Constraints That Drive This Story

* **Browsers:** desktop Chrome and Edge only. Tab audio capture is a Chromium feature.
* **Lag:** under 2 seconds between speech and words on screen.
* **No install:** no extension, no desktop app, no local server for the user.
* **Provided on site:** cloud credits for speech-to-text and LLM, sample meeting audio, a hosted demo environment.
* **Demo:** two people talk live on stage. The jury watches words appear, then opens the shared notes link. About 90 seconds.

---

## The Four Stages (every requirement belongs to one)

| Stage | Question | How it fails |
| -- | -- | -- |
| 1. Capture | How do we get audio out of the browser? | Permission denied, tab audio not shared, echo |
| 2. Stream | How do words appear while people still talk? | Lag over 2 s, wrong audio format, dropped connection |
| 3. Label | Who said each line? | Wrong speaker, unlabeled lines, no timestamp |
| 4. Summarize and share | What was decided, and where is the link? | Bad JSON from the LLM, slow Stop-to-notes, link not read-only |

Stages 1 to 3 are where the demo dies. Stage 4 is the easy part. We build in that order.

---

## Must Ship

| # | Requirement | Stage |
| -- | -- | -- |
| R1 | Record from the microphone **and** from a shared browser tab | 1 |
| R2 | Streaming transcript with under 2 seconds of lag | 2 |
| R3 | Speaker label and timestamp on every line | 3 |
| R4 | Summary, decisions and action items when recording stops | 4 |
| R5 | Shareable read-only link to the notes | 4 |
| R6 | Works on desktop Chrome and Edge | all |

## Stretch Goals (cheapest first)

| # | Goal | Idea | Effort |
| -- | -- | -- | -- |
| S1 | Highlight a moment live and jump to it later | Button stores the current timestamp; click-to-jump in the notes | about 1 hour |
| S2 | Send action items to Azure DevOps or Jira | One webhook POST per action item | under 2 hours |
| S3 | Ask questions of past meetings | Put the full transcript in the LLM context plus a chat box. No RAG | medium |
| S4 | Multi-language transcription | Provider language flag plus a UI selector | only if the provider makes it easy |

Stretch goals start only after the demo path (open, Record, Stop, notes link) passes on the stage laptop.

---

## Risks We Already Know About

1. **Speech services reject `MediaRecorder` output** (compressed webm/opus). The live path needs raw 16 kHz PCM16 from an `AudioWorklet`.
2. **Tab audio is easy to get wrong.** `getDisplayMedia` needs `video: true` even for audio only, and the user must tick "Share tab audio". Zero audio tracks must show a clear error.
3. **Two people on one mic (our stage demo) cannot use the mic-vs-tab label trick.** We need real streaming diarization. Labels are often wrong in the first seconds, so users can rename a speaker.
4. **Echo:** tab audio played through speakers is re-captured by the mic. Demo with headphones or turn on echo cancellation.
5. **Venue wifi or mic permission fails on stage.** We need a replay-sample-audio mode that uses the same pipeline.
6. **A tab crash loses the meeting.** The transcript is saved to the browser as it arrives.
7. **Guessable share links.** IDs are long and random, never 1, 2, 3.

---

## Acceptance Criteria

1. Pressing Record with the microphone shows the first words on screen within 2 seconds of speaking, measured by the lag log (captured time vs. render time).
2. Pressing Record with a shared tab that has "Share tab audio" ticked transcribes that tab. With the box unticked the app shows a clear error and does not start.
3. Mic and tab recorded together show different labels (for example "You" and "Remote") with no diarization needed.
4. Two people on one mic get different speaker labels on most lines in a 2-minute test. A speaker can be renamed and every line updates.
5. Every transcript line shows a speaker and a timestamp.
6. Interim text appears in grey and is replaced by final text in place, without the transcript jumping.
7. Pressing Stop produces a summary, a decisions list and an action-items list (task, owner, due, timestamp). Invalid LLM output is retried once, then shown as a transcript-only page with a clear message.
8. Time from Stop to the notes link being usable is under 10 seconds for a 5-minute meeting.
9. The share link is an unguessable ID. The page has no edit controls, and opening it in a private window works with no login.
10. Refreshing the tab or crashing it mid-meeting does not lose the transcript captured so far.
11. Replay-sample-audio mode runs the provided meeting audio through the same pipeline and produces notes.
12. The full demo path passes on desktop Chrome and on Edge, on the actual stage laptop and browser profile.
13. No API keys reach the browser. The browser only receives short-lived tokens.

---

## Out of Scope

* Mobile browsers, Firefox and Safari.
* Accounts, login, billing, teams.
* Editing notes after they are shared.
* Recording video.
* Storing audio long term (saving the audio file locally is optional).

---

## Working Agreements

* One owner per folder (see the plan). Edit someone else's folder only through a pull request they review.
* The shared types file is changed only after all four agree. Changing a type silently breaks three people.
* Secrets in environment variables only. Never commit a key or paste one into chat.
* Small pull requests, merged often. Nobody holds a branch for more than half a day.
* Each task ships with at least one test or a written manual check in `progress.md`.
* Update `progress.md` at every checkpoint so any member can resume from it.
