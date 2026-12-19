import { json, readJson, str } from "@/lib/server/http";
import { createSession, hashPassword } from "@/lib/server/auth";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

// POST {name, email, password, invite} → create the account and sign in.
// INVITE_CODE (env) keeps strangers out: only people you gave it to can register.
export async function POST(req: Request) {
  const b = await readJson(req);
  const name = str(b.name, 60).trim();
  const email = str(b.email, 200).trim().toLowerCase();
  const password = str(b.password, 200);
  const invite = str(b.invite, 100).trim();
  const need = (process.env.INVITE_CODE || "").trim();
  if (need && invite !== need) return json({ error: "Wrong invite code." }, { status: 403 });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: "Enter a valid email." }, { status: 400 });
  if (password.length < 8) return json({ error: "Password must be at least 8 characters." }, { status: 400 });
  if (await db.user.findUnique({ where: { email } })) return json({ error: "This email is already registered. Sign in instead." }, { status: 409 });

  const first = (await db.user.count()) === 0;
  const user = await db.user.create({ data: { email, name, passHash: await hashPassword(password) } });

  // The first account takes over the progress saved before accounts existed.
  if (first) {
    const old = await db.doc.findMany({ where: { path: { startsWith: "data/users/me/" } } });
    for (const d of old) {
      const path = `data/users/${user.id}/` + d.path.slice("data/users/me/".length);
      const coll = path.slice(0, path.lastIndexOf("/"));
      await db.doc.upsert({ where: { path }, create: { path, coll, data: d.data }, update: { data: d.data } });
      await db.doc.delete({ where: { path: d.path } });
    }
  }

  const cookie = await createSession(req, user.id);
  return json({ ok: true, id: user.id }, { headers: { "Set-Cookie": cookie } });
}
