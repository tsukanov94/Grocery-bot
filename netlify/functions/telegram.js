import { getStore } from "@netlify/blobs";

const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const API = `https://api.telegram.org/bot${TOKEN}`;

// ---------- Telegram API helper ----------
async function tg(method, payload) {
  const res = await fetch(`${API}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return res.json();
}

// ---------- Storage (Netlify Blobs, free on every Netlify site) ----------
function store() {
  return getStore("grocery-lists");
}
async function getList(chatId) {
  const data = await store().get(`chat_${chatId}`, { type: "json" });
  return Array.isArray(data) ? data : [];
}
async function saveList(chatId, items) {
  await store().setJSON(`chat_${chatId}`, items);
}

// ---------- Parsing "Хлеб 1 шт" -> {text, qty, unit} ----------
function parseItem(raw) {
  const text = raw.trim();
  const m = text.match(/^(.+?)\s+(\d+(?:[.,]\d+)?)\s*(шт|кг|г|л|мл)?\s*$/iu);
  if (m) {
    return {
      text: m[1].trim(),
      qty: parseFloat(m[2].replace(",", ".")),
      unit: (m[3] || "").toLowerCase(),
    };
  }
  return { text, qty: null, unit: "" };
}

function newId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

// ---------- Rendering ----------
function listText(items) {
  if (!items.length) {
    return "Список пуст 🛒\n\nПросто напишите товар, например:\nХлеб 1 шт\nЛук 1 кг\nМолоко 1 л";
  }
  return "🛒 Список покупок:";
}
function itemLabel(it) {
  const qty = it.qty != null ? ` (${it.qty}${it.unit ? " " + it.unit : ""})` : "";
  return `${it.done ? "✅" : "⬜"} ${it.text}${qty}`;
}
function buildKeyboard(items) {
  const rows = items.map((it) => [
    { text: itemLabel(it), callback_data: `t:${it.id}` },
    { text: "🗑", callback_data: `d:${it.id}` },
  ]);
  if (items.some((it) => it.done)) {
    rows.push([{ text: "Очистить отмеченные", callback_data: "clear_done" }]);
  }
  return { inline_keyboard: rows };
}
async function sendList(chatId) {
  const items = await getList(chatId);
  return tg("sendMessage", {
    chat_id: chatId,
    text: listText(items),
    reply_markup: buildKeyboard(items),
  });
}

const HELP = `Привет! Я список покупок 🛒

Просто напишите товар, можно с количеством:
Хлеб 1 шт
Лук 1 кг
Молоко 1 л
Кефир 0.5 л

Команды:
/list — показать список
/clear — убрать отмеченные пункты
/clearall — очистить весь список`;

export default async (req) => {
  try {
    if (!TOKEN) return new Response("no token", { status: 200 });
    const update = await req.json();

    // ----- Button taps -----
    if (update.callback_query) {
      const cq = update.callback_query;
      const chatId = cq.message.chat.id;
      const messageId = cq.message.message_id;
      let items = await getList(chatId);
      const data = cq.data || "";

      if (data === "clear_done") {
        items = items.filter((it) => !it.done);
      } else if (data.startsWith("t:")) {
        const id = data.slice(2);
        const it = items.find((i) => i.id === id);
        if (it) it.done = !it.done;
      } else if (data.startsWith("d:")) {
        const id = data.slice(2);
        items = items.filter((i) => i.id !== id);
      }

      await saveList(chatId, items);
      await tg("answerCallbackQuery", { callback_query_id: cq.id });
      await tg("editMessageText", {
        chat_id: chatId,
        message_id: messageId,
        text: listText(items),
        reply_markup: buildKeyboard(items),
      });
      return new Response("ok");
    }

    // ----- Text messages -----
    const msg = update.message;
    if (!msg || !msg.text) return new Response("ok");
    const chatId = msg.chat.id;
    const text = msg.text.trim();

    if (text === "/start" || text === "/help") {
      await tg("sendMessage", { chat_id: chatId, text: HELP });
    } else if (text === "/list") {
      await sendList(chatId);
    } else if (text === "/clear") {
      let items = await getList(chatId);
      items = items.filter((it) => !it.done);
      await saveList(chatId, items);
      await sendList(chatId);
    } else if (text === "/clearall") {
      await saveList(chatId, []);
      await tg("sendMessage", { chat_id: chatId, text: "Список очищен." });
    } else if (text.startsWith("/")) {
      // unknown command — ignore
    } else {
      const items = await getList(chatId);
      const parsed = parseItem(text);
      items.push({ id: newId(), ...parsed, done: false });
      await saveList(chatId, items);
      await tg("sendMessage", {
        chat_id: chatId,
        text: `Добавлено: ${itemLabel({ ...parsed, done: false })}`,
        reply_markup: buildKeyboard(items),
      });
    }

    return new Response("ok");
  } catch (err) {
    console.error(err);
    return new Response("ok");
  }
};
