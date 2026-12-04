import { AppError } from "@/lib/errors";
import type {
  AudioChunk,
  AudioSource,
  SttConnectOptions,
  SttProvider,
  SttResult,
  SttStatus,
  SttTokenResponse,
} from "@/types/shared";
import { MockSttProvider } from "./mock";
import { ResilientProvider, type ResilientDeps } from "./resilient";
import { fetchSttToken } from "./token-client";
import { WhisperProvider, type WhisperDeps } from "./whisper";

export type { SttProvider, SttConnectOptions, SttResult, SttStatus } from "@/types/shared";

export interface ProviderDeps {
  fetchToken?: (sessionId: string, source: AudioSource) => Promise<SttTokenResponse>;
  /** Mock clock multiplier. Default: 10 when the page URL has `?mockFast=1` (tests), else 1. */
  mockSpeed?: number;
  whisper?: WhisperDeps;
  resilient?: ResilientDeps;
}

function defaultMockSpeed(): number {
  const search = typeof location === "undefined" ? "" : location.search;
  return new URLSearchParams(search).get("mockFast") === "1" ? 10 : 1;
}

/**
 * One connection whose kind is decided by the server: it asks /api/stt-token and gets either `mock` (no server
 * needed) or a signed token for the stt-server. Each connect() fetches a fresh token, which is what a reconnect needs.
 */
export class RoutedProvider implements SttProvider {
  private delegate: SttProvider | null = null;
  private resultCbs: Array<(r: SttResult) => void> = [];
  private errorCbs: Array<(e: AppError) => void> = [];
  private statusCbs: Array<(s: SttStatus) => void> = [];
  private closed = false;

  constructor(private readonly deps: ProviderDeps = {}) {}

  async connect(opts: SttConnectOptions): Promise<void> {
    const fetchToken = this.deps.fetchToken ?? ((sid, src) => fetchSttToken(sid, src));
    const token = await fetchToken(opts.sessionId, opts.source);
    if (this.closed) throw new AppError("STT_UNAVAILABLE");
    const delegate: SttProvider =
      token.provider === "mock"
        ? new MockSttProvider({ speed: this.deps.mockSpeed ?? defaultMockSpeed() })
        : new WhisperProvider(token, this.deps.whisper);
    for (const cb of this.resultCbs) delegate.onResult(cb);
    for (const cb of this.errorCbs) delegate.onError(cb);
    for (const cb of this.statusCbs) delegate.onStatus(cb);
    this.delegate = delegate;
    await delegate.connect(opts);
  }

  sendAudio(chunk: AudioChunk): void {
    this.delegate?.sendAudio(chunk);
  }
  async finish(): Promise<void> {
    await this.delegate?.finish();
  }
  close(): void {
    this.closed = true;
    this.delegate?.close();
  }
  onResult(cb: (r: SttResult) => void): void {
    this.resultCbs.push(cb);
    this.delegate?.onResult(cb);
  }
  onError(cb: (e: AppError) => void): void {
    this.errorCbs.push(cb);
    this.delegate?.onError(cb);
  }
  onStatus(cb: (s: SttStatus) => void): void {
    this.statusCbs.push(cb);
    this.delegate?.onStatus(cb);
  }
}

/** The provider the recorder uses: token-routed (mock or Whisper) and resilient to dropped connections. */
export function createSttProvider(deps: ProviderDeps = {}): SttProvider {
  return new ResilientProvider(() => new RoutedProvider(deps), deps.resilient);
}
