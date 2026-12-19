// Telegram-бот: присылаешь слово или фразу (по-русски или по-английски) →
// бот переводит и по кнопке добавляет её в Words курса. Токен живёт только
// на сервере. Webhook: POST /api/telegram/webhook.
import "server-only";
import { randomUUID } from "node:crypto";
import { translateFast } from "./translate";
import { getDoc, setDoc } from "./docs";

const TOKEN = process.env.TELEGRAM_BOT_TOKEN || "";
const ALLOWED_CHAT = (process.env.TELEGRAM_ALLOWED_CHAT_ID || "").trim();
export const WEBHOOK_SECRET = process.env.TELEGRAM_WEBHOOK_SECRET || "";
const VOCAB = "data/users/me/lists/vocab";

export function hasTelegram(): boolean {
  return TOKEN.length > 0;
}

function isAllowed(chatId: number | string): boolean {
  if (!ALLOWED_CHAT) return true; // не задан — отвечаем всем (для первичной настройки)
  return String(chatId) === ALLOWED_CHAT;
}

// Same id scheme as the web app, so a word added here and the same word
// starred in a lesson are one entry.
function norm(s: string): string {
  return String(s || "").toLowerCase().replace(/[’']/g, "'").replace(/[^a-z0-9' -]/g, " ").replace(/\s+/g, " ").trim();
}
function wordId(en: string): string {
  let h = 5381;
  for (const ch of norm(en)) h = ((h * 33) ^ ch.charCodeAt(0)) >>> 0;
  return h.toString(36);
}

// --- Telegram Bot API ------------------------------------------------------
const API = (method: string) => `https://api.telegram.org/bot${TOKEN}/${method}`;

async function tg(method: string, body: unknown): Promise<void> {
  try {
    await fetch(API(method), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    /* best-effort */
  }
}
const sendMessage = (chatId: number | string, text: string, replyMarkup?: unknown) =>
  tg("sendMessage", { chat_id: chatId, text, parse_mode: "HTML", disable_web_page_preview: true, ...(replyMarkup ? { reply_markup: replyMarkup } : {}) });
const sendTyping = (chatId: number | string) => tg("sendChatAction", { chat_id: chatId, action: "typing" });
const answerCallback = (id: string, text?: string) => tg("answerCallbackQuery", { callback_query_id: id, ...(text ? { text } : {}) });
const editMessageText = (chatId: number | string, messageId: number, text: string, replyMarkup?: unknown) =>
  tg("editMessageText", { chat_id: chatId, message_id: messageId, text, parse_mode: "HTML", disable_web_page_preview: true, ...(replyMarkup ? { reply_markup: replyMarkup } : {}) });

/** Зарегистрировать webhook (server-side, токен не покидает сервер). */
export async function setWebhook(url: string): Promise<{ ok: boolean; description?: string }> {
  try {
    const res = await fetch(API("setWebhook"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url, allowed_updates: ["message", "callback_query"], ...(WEBHOOK_SECRET ? { secret_token: WEBHOOK_SECRET } : {}) }),
      signal: AbortSignal.timeout(15000),
    });
    return (await res.json()) as { ok: boolean; description?: string };
  } catch (e) {
    return { ok: false, description: (e as Error).message };
  }
}

// --- Ожидающие подтверждения переводы (в памяти, короткоживущие) -----------
type Pending = { sourceLang: "en" | "ru"; fixed: string; candidates: string[]; expires: number };
const pending = new Map<string, Pending>();
const PENDING_TTL_MS = 30 * 60 * 1000;
const awaitingManual = new Map<number, string>(); // chatId → token

function putPending(p: Omit<Pending, "expires">): string {
  const token = randomUUID().slice(0, 8);
  pending.set(token, { ...p, expires: Date.now() + PENDING_TTL_MS });
  const now = Date.now();
  for (const [k, v] of pending) if (v.expires < now) pending.delete(k);
  return token;
}

type TgUpdate = {
  message?: { chat: { id: number }; text?: string };
  callback_query?: { id: string; data?: string; message?: { chat: { id: number }; message_id: number } };
};

export async function handleUpdate(update: TgUpdate): Promise<void> {
  if (update.callback_query) return handleCallback(update.callback_query);
  if (update.message) return handleMessage(update.message);
}

/** Save to Words. Returns false when the word is already there. */
async function addWord(item: Pending, chosen: string): Promise<{ added: boolean; en: string; ru: string }> {
  const en = item.sourceLang === "ru" ? chosen : item.fixed;
  const ru = item.sourceLang === "ru" ? item.fixed : chosen;
  const id = wordId(en);
  const path = `${VOCAB}/${id}`;
  if (await getDoc(path)) return { added: false, en, ru };
  await setDoc(path, { en, ru, note: "", unit: "", t: Date.now(), ctx: "", src: "telegram" });
  return { added: true, en, ru };
}

async function handleMessage(msg: NonNullable<TgUpdate["message"]>): Promise<void> {
  const chatId = msg.chat.id;
  const text = (msg.text || "").trim();
  if (!text) return;

  if (text === "/start" || text === "/help" || text === "/id") {
    const idNote = ALLOWED_CHAT
      ? ""
      : `\n\nТвой chat id: <code>${chatId}</code>\nВпиши его в переменную <b>TELEGRAM_ALLOWED_CHAT_ID</b> на сервере, чтобы бот отвечал только тебе.`;
    await sendMessage(chatId, `Привет! Пришли слово или фразу — на русском или английском. Переведу и по кнопке добавлю в Words, они попадут в повторение.${idNote}`);
    return;
  }
  if (!isAllowed(chatId)) {
    await sendMessage(chatId, "Этот бот приватный.");
    return;
  }

  // Ждём ручной ввод перевода для ранее присланной фразы?
  const awaitToken = awaitingManual.get(chatId);
  if (awaitToken) {
    awaitingManual.delete(chatId);
    const item = pending.get(awaitToken);
    if (item && item.expires >= Date.now()) {
      pending.delete(awaitToken);
      const r = await addWord(item, text).catch(() => null);
      await sendMessage(chatId, r ? (r.added ? `✅ <b>${esc(r.en)}</b> — ${esc(r.ru)}\nДобавлено в Words.` : `Уже есть в Words: <b>${esc(r.en)}</b>`) : "⚠️ Не удалось сохранить. Попробуй позже.");
      return;
    }
  }

  void sendTyping(chatId);
  try {
    const result = await translateFast(text);
    if (result.candidates.length === 0) {
      await sendMessage(chatId, "Не удалось перевести. Попробуй переформулировать.");
      return;
    }
    const token = putPending({ sourceLang: result.sourceLang, fixed: result.fixed, candidates: result.candidates });
    const rows = result.candidates.map((t, i) => [{ text: `⭐ ${t}`.slice(0, 60), callback_data: `add:${token}:${i}` }]);
    rows.push([{ text: "✍️ Ввести свой перевод", callback_data: `own:${token}` }]);
    rows.push([{ text: "✖️ Не добавлять", callback_data: `skip:${token}` }]);
    await sendMessage(chatId, `<b>${esc(text)}</b>\nВыбери перевод — добавлю в Words:`, { inline_keyboard: rows });
  } catch {
    await sendMessage(chatId, "⚠️ Перевод временно недоступен (лимит или сеть). Попробуй ещё раз.");
  }
}

async function handleCallback(cb: NonNullable<TgUpdate["callback_query"]>): Promise<void> {
  const chatId = cb.message?.chat.id;
  const messageId = cb.message?.message_id;
  if (chatId === undefined || messageId === undefined) return answerCallback(cb.id);
  if (!isAllowed(chatId)) return answerCallback(cb.id, "Приватный бот");

  const [action, token, idx] = (cb.data || "").split(":");
  const item = token ? pending.get(token) : undefined;

  if (action === "skip") {
    if (token) pending.delete(token);
    awaitingManual.delete(chatId);
    await answerCallback(cb.id, "Отменено");
    await editMessageText(chatId, messageId, "✖️ Не добавлено.");
    return;
  }
  if (!item || item.expires < Date.now()) {
    await answerCallback(cb.id, "Устарело");
    await editMessageText(chatId, messageId, "⌛ Срок истёк — пришли фразу заново.");
    return;
  }
  if (action === "own") {
    awaitingManual.set(chatId, token);
    await answerCallback(cb.id, "Жду перевод");
    await editMessageText(chatId, messageId, `<b>${esc(item.fixed)}</b>\n✍️ Напиши свой перевод ответным сообщением.`);
    return;
  }
  if (action === "add") {
    const chosen = item.candidates[Number(idx)];
    if (!chosen) return answerCallback(cb.id);
    pending.delete(token);
    try {
      const r = await addWord(item, chosen);
      await answerCallback(cb.id, r.added ? "Добавлено ✅" : "Уже есть");
      await editMessageText(chatId, messageId, r.added ? `✅ <b>${esc(r.en)}</b> — ${esc(r.ru)}\nДобавлено в Words.` : `Уже есть в Words: <b>${esc(r.en)}</b>`);
    } catch {
      await answerCallback(cb.id, "Ошибка");
      await editMessageText(chatId, messageId, "⚠️ Не удалось сохранить. Попробуй позже.");
    }
    return;
  }
  await answerCallback(cb.id);
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
