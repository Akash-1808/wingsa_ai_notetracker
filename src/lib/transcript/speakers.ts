import type { SpeakerMap } from "@/types/shared";

// Who is who. A speaker is identified by a key ("mic", "tab", "spk:0", "spk:1", ...) and shown by a display name.
// Defaults: mic = "You", tab = "Remote", spk:N = "Speaker <order first seen, from 1>". The user can rename any key,
// and a rename applies to every line, past and future, because lines only carry the key.

export function isDiarizedKey(key: string): boolean {
  return key.startsWith("spk:");
}

export class SpeakerRegistry {
  private order: string[] = []; // diarized keys in the order they were first seen
  private seen = new Set<string>();
  private overrides = new Map<string, string>();

  /** Note that a key is in use; true the first time. The first call for a diarized key fixes its "Speaker N" number. */
  register(key: string): boolean {
    if (this.seen.has(key)) return false;
    this.seen.add(key);
    if (isDiarizedKey(key)) this.order.push(key);
    return true;
  }

  defaultName(key: string): string {
    if (key === "mic") return "You";
    if (key === "tab") return "Remote";
    const i = this.order.indexOf(key);
    return i >= 0 ? `Speaker ${i + 1}` : key;
  }

  nameFor(key: string): string {
    return this.overrides.get(key) ?? this.defaultName(key);
  }

  /** Returns true when the visible name changed. An empty name resets to the default. */
  rename(key: string, name: string): boolean {
    const before = this.nameFor(key);
    const clean = name.trim().replace(/\s+/g, " ").slice(0, 60);
    if (clean === "") this.overrides.delete(key);
    else this.overrides.set(key, clean);
    this.register(key);
    return this.nameFor(key) !== before;
  }

  /** Display names for the given keys (default: every key seen). */
  map(keys: Iterable<string> = this.seen): SpeakerMap {
    const out: SpeakerMap = {};
    for (const k of keys) out[k] = this.nameFor(k);
    return out;
  }

  /** Restore saved names (key to display name). Every entry is kept as the name for that key. */
  load(saved: SpeakerMap): void {
    for (const [key, name] of Object.entries(saved)) {
      this.register(key);
      this.overrides.set(key, name);
    }
  }
}
