import { handleSttToken } from "@/lib/stt/token-route";

// Issues the 60 s token the browser presents to the STT server. The secret never leaves the server.
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  return handleSttToken(req);
}
