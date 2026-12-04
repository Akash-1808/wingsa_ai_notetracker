import { AppError } from "@/lib/errors";
import type {
  AudioChunk,
  SttConnectOptions,
  SttProvider,
  SttResult,
  SttStatus,
  SttTokenResponse,
} from "@/types/shared";
import {
  buildStart,
  FINISH_MESSAGE,
  mapCloseCode,
  mapServerError,
  parseServerMessage,
  PING_MESSAGE,
} from "./whisper-protocol";

// WebSocket client for the self-hosted stt-server (plan 5.7). One instance = one connection; reconnecting is the job
// of ResilientProvider, which builds a fresh WhisperProvider (and fetches a fresh token) for each attempt.

/** The slice of the browser WebSocket this class uses, so tests can pass a fake. */
export interface SocketLike {
  binaryType: string;
  send(data: string | ArrayBufferView): void;
  close(code?: number): void;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: { code: number }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
}

export interface WhisperDeps {
  socketFactory?: (url: string) => SocketLike;
  /** Wait this long for `ready` before giving up (STT_UNAVAILABLE). */
  readyTimeoutMs?: number;
  /** Wait this long for `finished` after `finish`. A server that is behind decodes its queued audio first (default 10 s). */
  finishTimeoutMs?: number;
  /** Keep-alive when no audio has been sent for this long. */
  pingEveryMs?: number;
}

const MAX_QUEUED_CHUNKS = 150; // ~30 s of 200 ms chunks waiting for `ready`

export class WhisperProvider implements SttProvider {
  private readonly token: SttTokenResponse;
  private readonly deps: Required<WhisperDeps>;
  private resultCbs: Array<(r: SttResult) => void> = [];
  private errorCbs: Array<(e: AppError) => void> = [];
  private statusCbs: Array<(s: SttStatus) => void> = [];

  private ws: SocketLike | null = null;
  private source: SttConnectOptions["source"] = "mic";
  private ready = false;
  private closed = false;
  private finishing = false;
  private errorEmitted = false;
  private queue: AudioChunk[] = [];
  private lastSendAt = 0;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private finishedWaiters: Array<() => void> = [];

  constructor(token: SttTokenResponse, deps: WhisperDeps = {}) {
    this.token = token;
    this.deps = {
      socketFactory: deps.socketFactory ?? ((url) => new WebSocket(url) as unknown as SocketLike),
      readyTimeoutMs: deps.readyTimeoutMs ?? 5000,
      finishTimeoutMs: deps.finishTimeoutMs ?? 10_000,
      pingEveryMs: deps.pingEveryMs ?? 10_000,
    };
  }

  connect(opts: SttConnectOptions): Promise<void> {
    const { token, wsUrl } = this.token;
    if (this.token.provider !== "whisper" || !token || !wsUrl) {
      return Promise.reject(new AppError("STT_TOKEN_FAILED"));
    }
    this.source = opts.source;
    this.emitStatus("connecting");

    return new Promise<void>((resolve, reject) => {
      let settled = false;
      const fail = (code: ConstructorParameters<typeof AppError>[0]) => {
        if (settled) return;
        settled = true;
        clearTimeout(readyTimer);
        this.teardown();
        reject(new AppError(code));
      };

      let ws: SocketLike;
      try {
        ws = this.deps.socketFactory(wsUrl);
      } catch (e) {
        this.teardown();
        reject(new AppError("STT_UNAVAILABLE", { cause: e }));
        return;
      }
      this.ws = ws;
      ws.binaryType = "arraybuffer";
      const readyTimer = setTimeout(() => fail("STT_UNAVAILABLE"), this.deps.readyTimeoutMs);

      ws.onopen = () => ws.send(buildStart(opts, token));
      ws.onerror = () => {
        /* a close event always follows; it decides what to report */
      };
      ws.onmessage = (ev) => {
        if (typeof ev.data !== "string") return;
        const msg = parseServerMessage(ev.data, this.source);
        if (!msg) return;
        switch (msg.kind) {
          case "ready":
            if (settled) return;
            settled = true;
            clearTimeout(readyTimer);
            this.ready = true;
            this.startPing();
            for (const c of this.queue.splice(0)) this.sendNow(c);
            this.emitStatus("open");
            resolve();
            return;
          case "result":
            for (const cb of this.resultCbs) cb(msg.result);
            return;
          case "finished":
            this.resolveFinished();
            return;
          case "error":
            if (!settled) return fail(mapServerError(msg.code));
            this.emitError(new AppError(mapServerError(msg.code)));
            return;
          case "pong":
            return;
        }
      };
      ws.onclose = (ev) => {
        if (!settled) {
          // Closed before `ready`. 1006 = the socket never opened.
          return fail(ev.code === 1006 ? "STT_UNAVAILABLE" : mapCloseCode(ev.code));
        }
        this.resolveFinished();
        if (!this.closed && !this.finishing) this.emitError(new AppError(mapCloseCode(ev.code)));
        this.teardown();
      };
    });
  }

  sendAudio(chunk: AudioChunk): void {
    if (this.closed || this.finishing) return;
    if (!this.ready) {
      if (this.queue.length < MAX_QUEUED_CHUNKS) this.queue.push(chunk);
      return;
    }
    this.sendNow(chunk);
  }

  async finish(): Promise<void> {
    if (this.closed) return;
    if (!this.ready || !this.ws) {
      this.close();
      return;
    }
    this.finishing = true;
    const done = new Promise<void>((resolve) => this.finishedWaiters.push(resolve));
    const timeout = new Promise<void>((resolve) => setTimeout(resolve, this.deps.finishTimeoutMs));
    this.ws.send(FINISH_MESSAGE);
    await Promise.race([done, timeout]);
    this.close();
  }

  close(): void {
    if (this.closed) return;
    const ws = this.ws;
    this.teardown();
    try {
      ws?.close(1000);
    } catch {
      /* already closed */
    }
  }

  onResult(cb: (r: SttResult) => void): void {
    this.resultCbs.push(cb);
  }
  onError(cb: (e: AppError) => void): void {
    this.errorCbs.push(cb);
  }
  onStatus(cb: (s: SttStatus) => void): void {
    this.statusCbs.push(cb);
  }

  // ---- internals --------------------------------------------------------------------------------------------------

  private sendNow(chunk: AudioChunk): void {
    try {
      this.ws?.send(chunk.pcm16); // the view: only this chunk's bytes, little-endian on every supported platform
      this.lastSendAt = Date.now();
    } catch {
      /* the socket is going away; its close event reports it */
    }
  }

  private startPing(): void {
    this.lastSendAt = Date.now();
    this.pingTimer = setInterval(() => {
      if (Date.now() - this.lastSendAt >= this.deps.pingEveryMs) {
        try {
          this.ws?.send(PING_MESSAGE);
          this.lastSendAt = Date.now();
        } catch {
          /* ignore */
        }
      }
    }, this.deps.pingEveryMs);
  }

  private resolveFinished(): void {
    for (const w of this.finishedWaiters.splice(0)) w();
  }

  private teardown(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
    this.queue = [];
    this.resolveFinished();
    if (!this.closed) {
      this.closed = true;
      this.emitStatus("closed");
    }
  }

  private emitError(e: AppError): void {
    if (this.errorEmitted) return;
    this.errorEmitted = true;
    for (const cb of this.errorCbs) cb(e);
  }

  private emitStatus(s: SttStatus): void {
    for (const cb of this.statusCbs) cb(s);
  }
}
