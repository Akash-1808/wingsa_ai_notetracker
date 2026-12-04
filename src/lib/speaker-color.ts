// One colour per speaker key, shared by the live transcript and the notes page (no client code in here).
const PALETTE = [
  "bg-sky-100 text-sky-900 border-sky-300",
  "bg-amber-100 text-amber-900 border-amber-300",
  "bg-emerald-100 text-emerald-900 border-emerald-300",
  "bg-fuchsia-100 text-fuchsia-900 border-fuchsia-300",
  "bg-rose-100 text-rose-900 border-rose-300",
  "bg-violet-100 text-violet-900 border-violet-300",
];

export function speakerColor(key: string): string {
  let h = 0;
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length];
}
