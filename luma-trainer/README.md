# English course

Interactive English courses: books with lessons (theory + exercises), saved words,
spaced repetition (FSRS), daily goal, progress. Russian translation of any selected
text. A Telegram bot adds words to your list.

Stack: **Next.js 16 · TypeScript · Prisma (SQLite locally, Postgres in prod)**. Port **3400**.

## How it is built

- `public/course.html` — the whole app UI (one page). `/` serves it.
- `public/runtime.js` — connects the page to this server: storage, AI, voice.
- `app/api/kv` — storage. Everything (lesson progress, words, settings, books,
  generated lessons) is saved as small JSON documents in the `Doc` table.
- `app/api/ai` — AI on the server (Gemini first, then Anthropic). Used for
  translations, new books and lessons, answer options and example sentences.
  API keys stay on the server.
- `app/api/tts` — server voice (Deepgram / Gemini / Azure, whichever is set);
  without keys the page uses the browser voice.
- `app/api/telegram/webhook` — Telegram bot: send a word or phrase, pick a
  translation, it goes to Words.

## Run locally

```bash
npm install
npx prisma db push
npm run dev -- -p 3400
```

Open http://localhost:3400.

## Environment (`.env`, server only)

```
DATABASE_URL="file:./prisma/luma.db"      # prod: postgres://…
GEMINI_API_KEY="…"                         # main AI provider
ANTHROPIC_API_KEY="…"                      # fallback AI provider (optional)
DEEPGRAM_API_KEY="…"                       # server voice (optional)
TELEGRAM_BOT_TOKEN="…"                     # bot (optional)
TELEGRAM_ALLOWED_CHAT_ID="…"               # only you can use the bot
TELEGRAM_WEBHOOK_SECRET="…"
```

The app has no login: anyone with the address can open it. Keep the address
private, or put it behind a password on the hosting side.
