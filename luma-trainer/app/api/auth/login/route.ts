import { json, readJson, str } from "@/lib/server/http";
import { createSession, verifyPassword } from "@/lib/server/auth";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const b = await readJson(req);
  const email = str(b.email, 200).trim().toLowerCase();
  const password = str(b.password, 200);
  const user = email ? await db.user.findUnique({ where: { email } }) : null;
  if (!user || !(await verifyPassword(password, user.passHash))) {
    await new Promise((r) => setTimeout(r, 400));
    return json({ error: "Wrong email or password." }, { status: 401 });
  }
  const cookie = await createSession(req, user.id);
  return json({ ok: true, id: user.id }, { headers: { "Set-Cookie": cookie } });
}
