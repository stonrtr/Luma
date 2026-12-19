import { json } from "@/lib/server/http";
import { getUser, LIMITS, unauthorized, usageToday } from "@/lib/server/auth";
import { botUsername, hasTelegram } from "@/lib/server/telegram";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const u = await getUser(req);
  if (!u) return unauthorized();
  return json(
    {
      id: u.id,
      email: u.email,
      name: u.name,
      telegram: { available: hasTelegram(), linked: !!u.tgChatId, bot: hasTelegram() ? await botUsername() : "" },
      usage: await usageToday(u.id),
      limits: LIMITS,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
