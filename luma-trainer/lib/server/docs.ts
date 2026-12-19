// Path-addressed JSON documents (a tiny document store on top of Prisma).
import "server-only";
import { db } from "../db";

const OK_PATH = /^[A-Za-z0-9_\-./]{1,300}$/;

export function splitPath(path: string): { coll: string; id: string } | null {
  if (!OK_PATH.test(path) || path.includes("..")) return null;
  const i = path.lastIndexOf("/");
  if (i <= 0 || i === path.length - 1) return null;
  return { coll: path.slice(0, i), id: path.slice(i + 1) };
}

export async function listDocs(coll: string): Promise<{ id: string; data: unknown }[]> {
  const rows = await db.doc.findMany({ where: { coll } });
  return rows.map((r: { path: string; data: string }) => ({ id: r.path.slice(coll.length + 1), data: safeParse(r.data) }));
}

export async function getDoc(path: string): Promise<unknown | null> {
  const r = await db.doc.findUnique({ where: { path } });
  return r ? safeParse(r.data) : null;
}

export async function setDoc(path: string, data: unknown): Promise<void> {
  const p = splitPath(path);
  if (!p) throw new Error("bad path");
  const json = JSON.stringify(data ?? {});
  await db.doc.upsert({ where: { path }, create: { path, coll: p.coll, data: json }, update: { data: json } });
}

export async function deleteDoc(path: string): Promise<void> {
  await db.doc.deleteMany({ where: { path } });
}

function safeParse(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return {};
  }
}
