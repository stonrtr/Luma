import { randomBytes } from "node:crypto";
import { json } from "@/lib/server/http";
import { getUser, unauthorized } from "@/lib/server/auth";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

// POST → a fresh one-time code to link the Telegram bot to this account.
export async function POST(req: Request) {
  const u = await getUser(req);
  if (!u) return unauthorized();
  const code = randomBytes(5).toString("hex").toUpperCase();
  await db.user.update({ where: { id: u.id }, data: { tgCode: code } });
  return json({ code });
}

// DELETE → unlink the bot.
export async function DELETE(req: Request) {
  const u = await getUser(req);
  if (!u) return unauthorized();
  await db.user.update({ where: { id: u.id }, data: { tgChatId: null, tgCode: null } });
  return json({ ok: true });
}
