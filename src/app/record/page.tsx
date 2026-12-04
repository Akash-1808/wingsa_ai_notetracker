import type { Metadata } from "next";
import { RecordView } from "./RecordView";
import type { AudioSource } from "@/types/shared";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Recording – Meeting Notes" };

type Params = Record<string, string | string[] | undefined>;

function first(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

/** `?sources=mic`, `mic,tab`, `tab` or `replay`; anything else means the microphone. */
function parseSources(raw: string | undefined): AudioSource[] | "replay" {
  if (raw === "replay") return "replay";
  const set = new Set((raw ?? "mic").split(",").filter((s): s is AudioSource => s === "mic" || s === "tab"));
  return set.size > 0 ? [...set] : ["mic"];
}

export default async function RecordPage({ searchParams }: { searchParams: Promise<Params> }) {
  const params = await searchParams;
  return <RecordView sources={parseSources(first(params.sources))} debug={first(params.debug) === "1"} />;
}
