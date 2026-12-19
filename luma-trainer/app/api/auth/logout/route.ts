import { json } from "@/lib/server/http";
import { clearCookie, endSession } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  await endSession(req);
  return json({ ok: true }, { headers: { "Set-Cookie": clearCookie(req) } });
}
