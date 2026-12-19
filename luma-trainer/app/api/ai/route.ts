import { json, readJson, str } from "@/lib/server/http";
import { getUser, limitReached, takeQuota, unauthorized } from "@/lib/server/auth";
import { askJson, hasAnyLLM } from "@/lib/server/llm";

export const dynamic = "force-dynamic";

const SYSTEM =
  "You are the content engine of an English-learning web app for a Russian-speaking professional. " +
  "Follow the user's instructions exactly and reply with ONE valid JSON object only — no prose, no code fences.";

// POST {prompt, tier?} → JSON object produced by the LLM cascade (Gemini → Anthropic).
export async function POST(req: Request) {
  const me = await getUser(req);
  if (!me) return unauthorized();
  if (!hasAnyLLM()) return json({ error: "no-llm" }, { status: 503 });
  const body = await readJson(req);
  const prompt = str(body.prompt, 20000).trim();
  if (!prompt) return json({ error: "empty" }, { status: 400 });
  if (!(await takeQuota(me.id, "ai"))) return limitReached();
  const long = prompt.length > 1500; // lesson / book generation needs more time
  try {
    const { result } = await askJson<Record<string, unknown>>(
      SYSTEM,
      prompt,
      (o) => (o && typeof o === "object" && !Array.isArray(o) ? (o as Record<string, unknown>) : null),
      { timeoutMs: long ? 60000 : 20000 }
    );
    return json(result);
  } catch (e) {
    const msg = (e as Error).message || "";
    const limited = /429|quota|rate.?limit/i.test(msg);
    return json({ error: limited ? "rate_limited" : "failed" }, { status: limited ? 429 : 502 });
  }
}
