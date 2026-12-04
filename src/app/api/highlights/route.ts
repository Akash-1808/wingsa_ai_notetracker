import { handleLiveHighlights } from "@/lib/notes/live-highlights-route";

export const dynamic = "force-dynamic";
export async function POST(req: Request): Promise<Response> {
  return handleLiveHighlights(req);
}
