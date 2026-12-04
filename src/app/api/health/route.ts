// Provider names only. Never return keys, URLs with credentials, or secrets here.
export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json({
    ok: true,
    stt: process.env.STT_PROVIDER ?? "mock",
    llm: process.env.LLM_PROVIDER ?? "mock",
    storage: process.env.STORAGE ?? "file",
  });
}
