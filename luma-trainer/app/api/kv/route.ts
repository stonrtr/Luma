import { json, readJson, badRequest } from "@/lib/server/http";
import { getUser, unauthorized } from "@/lib/server/auth";
import { deleteDoc, getDoc, listDocs, setDoc, splitPath } from "@/lib/server/docs";

export const dynamic = "force-dynamic";

// Each account can only touch its own documents: data/users/<its id>/...
const mine = (p: string, id: string) => p === `data/users/${id}` || p.startsWith(`data/users/${id}/`);

// GET ?coll=<collection> → all docs in the collection; GET ?path=<doc> → one doc.
export async function GET(req: Request) {
  const me = await getUser(req);
  if (!me) return unauthorized();
  const url = new URL(req.url);
  const coll = url.searchParams.get("coll");
  const path = url.searchParams.get("path");
  if (coll) {
    if (!/^[A-Za-z0-9_\-./]{1,300}$/.test(coll) || coll.includes("..") || !mine(coll, me.id)) return badRequest("bad coll");
    return json({ docs: await listDocs(coll) }, { headers: { "Cache-Control": "no-store" } });
  }
  if (path) {
    if (!splitPath(path) || !mine(path, me.id)) return badRequest("bad path");
    const data = await getDoc(path);
    return json({ exists: data !== null, data }, { headers: { "Cache-Control": "no-store" } });
  }
  return badRequest("coll or path required");
}

// PUT {path, data} → create or replace a doc.
export async function PUT(req: Request) {
  const me = await getUser(req);
  if (!me) return unauthorized();
  const body = await readJson<{ path?: string; data?: unknown }>(req);
  const path = typeof body.path === "string" ? body.path : "";
  if (!splitPath(path) || !mine(path, me.id)) return badRequest("bad path");
  const size = JSON.stringify(body.data ?? {}).length;
  if (size > 900_000) return badRequest("too large");
  await setDoc(path, body.data ?? {});
  return json({ ok: true });
}

// DELETE ?path=<doc>
export async function DELETE(req: Request) {
  const me = await getUser(req);
  if (!me) return unauthorized();
  const path = new URL(req.url).searchParams.get("path") || "";
  if (!splitPath(path) || !mine(path, me.id)) return badRequest("bad path");
  await deleteDoc(path);
  return json({ ok: true });
}
