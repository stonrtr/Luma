import { synthesize, hasAnyTts, availableVoices } from "@/lib/server/tts";
import { json, readJson, str } from "@/lib/server/http";
import { getUser, limitReached, takeQuota, unauthorized } from "@/lib/server/auth";

// GET → доступен ли серверный TTS и список голосов текущего провайдера.
export async function GET() {
  // no-store: список голосов не должен кэшироваться (иначе при смене провайдера
  // клиент показывает старые голоса).
  return json({ available: hasAnyTts(), voices: availableVoices() }, { headers: { "Cache-Control": "no-store" } });
}

// POST → аудио английской фразы (mp3/wav). Ключи не покидают сервер (§19, §28).
export async function POST(req: Request) {
  const me = await getUser(req);
  if (!me) return unauthorized();
  const body = await readJson(req);
  const text = str(body.text, 500).trim();
  const voice = str(body.voice, 100);
  if (!text) return json({ error: "empty" }, { status: 400 });

  if (!hasAnyTts()) return json({ error: "unavailable" }, { status: 503 });

  if (!(await takeQuota(me.id, "tts"))) return limitReached();
  const result = await synthesize(text, voice);
  if (!result) return json({ error: "tts-failed" }, { status: 502 });

  return new Response(new Uint8Array(result.audio), {
    headers: {
      "Content-Type": result.contentType,
      "Cache-Control": "private, max-age=86400",
    },
  });
}
