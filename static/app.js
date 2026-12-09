"use strict";

/*
 * Фронтенд без фреймворков.
 * - Распознавание речи: Web Speech API (SpeechRecognition) — встроено в Chrome и Edge.
 * - Озвучка ответов: speechSynthesis — встроено во все современные браузеры.
 * - Всё остальное — запросы к нашему FastAPI (/api/...).
 */

const $ = (selector) => document.querySelector(selector);

const MODE_LABELS = { general: "General Speaking", academic: "Academic Speaking (IELTS)" };
const CATEGORY_LABELS = {
  grammar: "Грамматика",
  vocabulary: "Лексика",
  naturalness: "Естественность",
  coherence: "Связность",
};

const state = {
  mode: null, // режим, выбранный на главной
  session: null, // текущая сессия (объект из API)
  busy: false, // ждём ответа сервера
  recording: false, // микрофон включён
};

// ---------------------------------------------------------------------------
// Утилиты
// ---------------------------------------------------------------------------

/** Создаёт DOM-элемент. Текст ставим через textContent, чтобы не было XSS. */
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

/** Запрос к нашему API. При ошибке бросает Error с понятным сообщением. */
async function api(method, url, body) {
  const options = { method, headers: {} };
  if (body !== undefined) {
    options.headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(body);
  }
  const res = await fetch(url, options);
  if (res.status === 204) return null;
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* ответ не JSON */
  }
  if (!res.ok) {
    let message = `Ошибка сервера (${res.status})`;
    if (data && typeof data.detail === "string") message = data.detail;
    else if (data && Array.isArray(data.detail)) message = data.detail.map((d) => d.msg).join("; ");
    throw new Error(message);
  }
  return data;
}

function showScreen(name) {
  for (const screen of ["home", "chat", "report"]) {
    $(`#screen-${screen}`).hidden = screen !== name;
  }
  window.scrollTo(0, 0);
}

function formatDate(iso) {
  if (!iso) return "";
  return new Date(iso).toLocaleString("ru-RU", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function wordCount(text) {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

function scoreScale(mode) {
  return mode === "academic" ? 9 : 10;
}

// ---------------------------------------------------------------------------
// Озвучка (text-to-speech)
// ---------------------------------------------------------------------------

const tts = {
  supported: "speechSynthesis" in window,
  enabled: localStorage.getItem("tts") !== "off",
  rate: parseFloat(localStorage.getItem("ttsRate") || "0.95"),
  voices: [],
};

function loadVoices() {
  tts.voices = speechSynthesis.getVoices().filter((v) => v.lang.startsWith("en"));
}

if (tts.supported) {
  loadVoices();
  speechSynthesis.onvoiceschanged = loadVoices;
}

function pickVoice(lang) {
  const sameLang = tts.voices.filter((v) => v.lang.replace("_", "-").startsWith(lang));
  const pool = sameLang.length ? sameLang : tts.voices;
  // "Natural"/"Online" голоса в Edge и голоса Google в Chrome звучат заметно лучше системных.
  return (
    pool.find((v) => /natural|online/i.test(v.name)) ||
    pool.find((v) => /google/i.test(v.name)) ||
    pool[0] ||
    null
  );
}

function speechLang() {
  return state.session && state.session.mode === "academic" ? "en-GB" : "en-US";
}

/** Произнести текст. force=true — даже если озвучка выключена (кнопка «Прослушать»). */
function speak(text, force = false) {
  if (!tts.supported || (!tts.enabled && !force)) return;
  speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = speechLang();
  const voice = pickVoice(utterance.lang);
  if (voice) utterance.voice = voice;
  utterance.rate = tts.rate;
  speechSynthesis.speak(utterance);
}

function stopSpeaking() {
  if (tts.supported) speechSynthesis.cancel();
}

// ---------------------------------------------------------------------------
// Распознавание речи (speech-to-text)
// ---------------------------------------------------------------------------

const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;

const rec = {
  instance: null,
  baseText: "", // текст, который уже был в поле до включения микрофона
  finalText: "", // окончательно распознанные фразы
  firstAt: null, // время первого распознанного слова
  lastAt: null, // время последнего распознанного слова
};

function setMicStatus(text) {
  $("#mic-status").textContent = text;
}

function updateMicUi() {
  const mic = $("#mic-btn");
  mic.classList.toggle("recording", state.recording);
  mic.setAttribute("aria-label", state.recording ? "Остановить и отправить" : "Начать говорить");
  if (state.recording) setMicStatus("Слушаю… Нажми ещё раз, чтобы отправить");
  else if (!state.busy) setMicStatus(SpeechRecognition ? "Нажми, чтобы говорить" : "");
}

function startRecording() {
  if (!SpeechRecognition || state.busy || state.recording) return;
  stopSpeaking(); // чтобы микрофон не "услышал" голос тьютора

  const recognition = new SpeechRecognition();
  recognition.lang = speechLang();
  recognition.continuous = true;
  recognition.interimResults = true;

  rec.instance = recognition;
  rec.baseText = $("#input").value.trim();
  rec.finalText = "";
  rec.firstAt = null;
  rec.lastAt = null;

  recognition.onresult = (event) => {
    const now = performance.now();
    if (rec.firstAt === null) rec.firstAt = now;
    rec.lastAt = now;
    let interim = "";
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const transcript = event.results[i][0].transcript;
      if (event.results[i].isFinal) rec.finalText += transcript.trim() + " ";
      else interim += transcript;
    }
    $("#input").value = [rec.baseText, (rec.finalText + interim).trim()].filter(Boolean).join(" ");
  };

  recognition.onerror = (event) => {
    if (event.error === "not-allowed" || event.error === "service-not-allowed") {
      stopRecording(false);
      setMicStatus("Нет доступа к микрофону — разреши его в настройках браузера");
    } else if (event.error === "network") {
      stopRecording(false);
      setMicStatus("Распознавание речи недоступно: нужен интернет и браузер Chrome или Edge");
    }
    // "no-speech" и "aborted" не страшны: onend перезапустит распознавание
  };

  // Chrome сам останавливает распознавание после паузы — перезапускаем, пока микрофон включён.
  recognition.onend = () => {
    if (state.recording && rec.instance === recognition) {
      try {
        recognition.start();
      } catch {
        /* уже запущено */
      }
    }
  };

  state.recording = true;
  recognition.start();
  updateMicUi();
}

/** Выключить микрофон. send=true — сразу отправить распознанный текст. */
function stopRecording(send = true) {
  const recognition = rec.instance;
  state.recording = false;
  rec.instance = null;
  updateMicUi();
  if (!recognition) return;

  let sent = false;
  const finish = () => {
    if (sent) return;
    sent = true;
    if (send) sendMessage();
  };
  // Последний кусок текста приходит после stop(), поэтому отправляем по событию onend
  // (и на всякий случай по таймеру, если onend не придёт).
  recognition.onend = finish;
  setTimeout(finish, 1500);
  try {
    recognition.stop();
  } catch {
    finish();
  }
}

function takeSpeechSeconds() {
  let seconds = null;
  if (rec.firstAt !== null && rec.lastAt !== null) {
    const measured = (rec.lastAt - rec.firstAt) / 1000;
    if (measured >= 1) seconds = Math.round(measured * 10) / 10;
  }
  rec.firstAt = null;
  rec.lastAt = null;
  return seconds;
}

// ---------------------------------------------------------------------------
// Таймер для IELTS Part 2 (1 минута подготовки + 2 минуты речи)
// ---------------------------------------------------------------------------

const timer = { id: null, phase: null };

function renderTime(seconds) {
  const m = Math.floor(seconds / 60);
  const s = String(seconds % 60).padStart(2, "0");
  $("#timer").textContent = `${m}:${s}`;
}

function countdown(seconds, onDone) {
  clearInterval(timer.id);
  let left = seconds;
  renderTime(left);
  timer.id = setInterval(() => {
    left -= 1;
    renderTime(Math.max(left, 0));
    if (left <= 0) {
      clearInterval(timer.id);
      onDone();
    }
  }, 1000);
}

function resetTimer() {
  clearInterval(timer.id);
  timer.phase = null;
  $("#timer-label").textContent = "Подготовка";
  renderTime(60);
  const btn = $("#timer-btn");
  btn.hidden = false;
  btn.textContent = "Начать подготовку (1 мин)";
}

function startTalkPhase() {
  timer.phase = "talk";
  $("#timer-label").textContent = "Говори";
  $("#timer-btn").hidden = true;
  startRecording();
  countdown(120, () => {
    timer.phase = null;
    $("#timer-label").textContent = "Время вышло";
    if (state.recording) stopRecording(true);
  });
}

function onTimerButton() {
  if (timer.phase === null) {
    timer.phase = "prep";
    stopSpeaking();
    $("#timer-btn").textContent = "Я готов — говорить";
    countdown(60, startTalkPhase);
  } else if (timer.phase === "prep") {
    startTalkPhase();
  }
}

function stopTimer() {
  if (timer.phase === null) return;
  clearInterval(timer.id);
  timer.phase = null;
  $("#timer-label").textContent = "Готово";
  $("#timer-btn").hidden = true;
}

function updateCueCard(message) {
  if (message.stage !== "Part 2") {
    stopTimer();
    $("#cue-card").hidden = true;
    return;
  }
  if (message.cue_card) {
    $("#cue-text").textContent = message.cue_card;
    $("#cue-card").hidden = false;
    resetTimer();
  }
}

// ---------------------------------------------------------------------------
// Отрисовка сообщений
// ---------------------------------------------------------------------------

function tutorNode(message) {
  const wrap = el("div", "msg tutor");
  wrap.append(el("div", "bubble", message.text));
  const replay = el("button", "link-btn", "▶ Прослушать");
  replay.type = "button";
  replay.addEventListener("click", () => speak(message.text, true));
  wrap.append(replay);
  return wrap;
}

function feedbackNode(message) {
  const box = el("div", "feedback");
  const corrections = message.corrections || [];

  if (corrections.length === 0) box.append(el("div", "ok", "Ошибок не найдено"));
  for (const c of corrections) {
    const row = el("div", "corr");
    row.append(el("span", "cat", CATEGORY_LABELS[c.category] || c.category));
    const line = el("div", "corr-line");
    line.append(el("del", null, c.original), el("span", "arrow", "→"), el("ins", null, c.corrected));
    row.append(line, el("div", "expl", c.explanation));
    box.append(row);
  }

  if (message.better_version) {
    const better = el("div", "better");
    better.append(el("div", "label", "Как сказать естественнее"), el("div", "better-text", message.better_version));
    const listen = el("button", "link-btn", "▶ Прослушать");
    listen.type = "button";
    listen.addEventListener("click", () => speak(message.better_version, true));
    better.append(listen);
    box.append(better);
  }

  if (message.useful_phrases && message.useful_phrases.length) {
    const phrases = el("div", "phrases");
    phrases.append(el("div", "label", "Полезные фразы"));
    const chips = el("div", "chips");
    for (const phrase of message.useful_phrases) chips.append(el("span", "chip", phrase));
    phrases.append(chips);
    box.append(phrases);
  }
  return box;
}

function userNode(message, pending = false) {
  const wrap = el("div", "msg user" + (pending ? " pending" : ""));
  wrap.append(el("div", "bubble", message.text));
  if (message.speech_seconds) {
    const words = wordCount(message.text);
    const wpm = Math.round(words / (message.speech_seconds / 60));
    wrap.append(el("div", "speech-meta", `${words} слов · ${Math.round(message.speech_seconds)} с · ${wpm} слов/мин`));
  }
  if (!pending) wrap.append(feedbackNode(message));
  return wrap;
}

function messageNode(message) {
  return message.role === "user" ? userNode(message) : tutorNode(message);
}

function scrollToBottom() {
  window.scrollTo({ top: document.body.scrollHeight, behavior: "smooth" });
}

function addTutorMessage(message, speakIt) {
  $("#messages").append(tutorNode(message));
  $("#stage-badge").textContent = message.stage || "";
  updateCueCard(message);
  scrollToBottom();
  if (speakIt) speak(message.text);
}

// ---------------------------------------------------------------------------
// Диалог
// ---------------------------------------------------------------------------

function setBusy(busy) {
  state.busy = busy;
  $("#send-btn").disabled = busy;
  $("#finish-btn").disabled = busy;
  $("#mic-btn").disabled = busy || !SpeechRecognition;
  if (busy) setMicStatus("Тьютор думает…");
  else updateMicUi();
}

function showChatError(text) {
  $("#chat-error").textContent = text;
}

function enterChat(session, messages) {
  state.session = session;
  $("#chat-mode").textContent = `${MODE_LABELS[session.mode]} · ${session.level}`;
  $("#messages").replaceChildren(...messages.map(messageNode));
  $("#input").value = "";
  showChatError("");

  // Восстанавливаем этап и карточку Part 2 (если вернулись к незавершённой сессии).
  const tutorMessages = messages.filter((m) => m.role === "assistant");
  const last = tutorMessages[tutorMessages.length - 1];
  $("#stage-badge").textContent = last ? last.stage || "" : "";
  $("#cue-card").hidden = true;
  if (last && last.stage === "Part 2") {
    const withCard = [...tutorMessages].reverse().find((m) => m.cue_card);
    if (withCard) updateCueCard(withCard);
  }

  showScreen("chat");
  setBusy(false);
  scrollToBottom();
}

async function sendMessage() {
  if (state.busy || !state.session) return;
  if (state.recording) {
    stopRecording(true); // отправит сам после остановки микрофона
    return;
  }
  const text = $("#input").value.trim();
  if (!text) return;

  stopTimer();
  stopSpeaking();
  showChatError("");
  const speechSeconds = takeSpeechSeconds();
  $("#input").value = "";

  const pendingNode = userNode({ text, speech_seconds: speechSeconds }, true);
  const typingNode = el("div", "msg tutor typing");
  typingNode.append(el("div", "bubble", "Тьютор думает…"));
  $("#messages").append(pendingNode, typingNode);
  scrollToBottom();
  setBusy(true);

  try {
    const turn = await api("POST", `/api/sessions/${state.session.id}/messages`, {
      text,
      speech_seconds: speechSeconds,
    });
    pendingNode.replaceWith(userNode(turn.user_message));
    typingNode.remove();
    setBusy(false);
    addTutorMessage(turn.tutor_message, true);
  } catch (err) {
    pendingNode.remove();
    typingNode.remove();
    $("#input").value = text; // возвращаем текст, чтобы не пришлось говорить заново
    setBusy(false);
    showChatError(err.message);
  }
}

async function finishSession() {
  if (state.busy || !state.session) return;
  if (state.recording) stopRecording(false);
  stopTimer();
  stopSpeaking();
  showChatError("");
  setBusy(true);
  $("#finish-btn").textContent = "Оцениваю…";
  try {
    const detail = await api("POST", `/api/sessions/${state.session.id}/finish`);
    showReport(detail);
  } catch (err) {
    showChatError(err.message);
  } finally {
    setBusy(false);
    $("#finish-btn").textContent = "Завершить и оценить";
  }
}

// ---------------------------------------------------------------------------
// Отчёт
// ---------------------------------------------------------------------------

function listBlock(title, items) {
  const panel = el("section", "panel");
  panel.append(el("h2", null, title));
  if (!items || items.length === 0) {
    panel.append(el("p", "empty", "—"));
    return panel;
  }
  const ul = el("ul");
  for (const item of items) ul.append(el("li", null, item));
  panel.append(ul);
  return panel;
}

function statTile(value, label) {
  const tile = el("div", "stat-tile");
  tile.append(el("div", "stat-value", value), el("div", "stat-label", label));
  return tile;
}

function showReport(detail) {
  state.session = detail;
  const report = detail.report;
  const root = $("#report");
  root.replaceChildren();

  const head = el("div", "report-head");
  head.append(
    el("h1", null, "Итоги тренировки"),
    el("div", "report-sub", `${MODE_LABELS[detail.mode]} · уровень ${detail.level} · ${formatDate(detail.created_at)}`)
  );
  root.append(head);

  // Общая оценка + критерии
  const max = scoreScale(detail.mode);
  const scoreCard = el("div", "score-card");
  const overall = el("div", "overall");
  overall.append(
    el("div", "overall-num", String(report.overall_score)),
    el("div", "overall-label", detail.mode === "academic" ? "IELTS band (по тексту)" : "из 10")
  );
  const criteria = el("div", "criteria");
  for (const c of report.criteria) {
    const item = el("div", "criterion");
    const top = el("div", "criterion-top");
    top.append(el("span", null, c.name), el("span", null, `${c.score} / ${max}`));
    const bar = el("div", "criterion-bar");
    const fill = el("span");
    fill.style.width = `${Math.max(0, Math.min(100, (c.score / max) * 100))}%`;
    bar.append(fill);
    item.append(top, bar, el("div", "criterion-comment", c.comment));
    criteria.append(item);
  }
  scoreCard.append(overall, criteria);
  root.append(scoreCard);

  // Статистика речи
  const stats = report.stats || {};
  const statsRow = el("div", "stats-row");
  statsRow.append(
    statTile(String(stats.answers ?? "—"), "ответов"),
    statTile(String(stats.total_words ?? "—"), "слов сказано"),
    statTile(String(stats.avg_words_per_answer ?? "—"), "слов в среднем ответе"),
    statTile(stats.words_per_minute ? String(stats.words_per_minute) : "—", "слов в минуту")
  );
  root.append(statsRow);

  const summary = el("div", "summary");
  summary.append(el("h2", null, "Общий вывод"), el("p", null, report.summary));
  root.append(summary);

  const grid = el("div", "report-grid");
  grid.append(
    listBlock("Сильные стороны", report.strengths),
    listBlock("Над чем поработать", report.weaknesses),
    listBlock("Типичные ошибки", report.top_mistakes),
    listBlock("Слова и фразы для запоминания", report.vocabulary_to_learn)
  );
  root.append(grid, listBlock("Что делать дальше", report.next_steps));

  if (detail.messages && detail.messages.length) {
    const transcript = el("details", "transcript");
    transcript.append(el("summary", null, "Весь диалог с разбором"));
    const list = el("div", "messages");
    list.append(...detail.messages.map(messageNode));
    transcript.append(list);
    root.append(transcript);
  }

  const actions = el("div", "report-actions");
  const again = el("button", "primary", "Новая тренировка");
  again.type = "button";
  again.addEventListener("click", goHome);
  actions.append(again);
  root.append(actions);

  showScreen("report");
}

// ---------------------------------------------------------------------------
// Главный экран
// ---------------------------------------------------------------------------

function selectMode(mode) {
  state.mode = mode;
  for (const card of document.querySelectorAll(".mode-card")) {
    card.classList.toggle("selected", card.dataset.mode === mode);
  }
  const btn = $("#start-btn");
  btn.disabled = false;
  btn.textContent = `Начать: ${MODE_LABELS[mode]}`;
}

async function startSession() {
  if (!state.mode) return;
  const btn = $("#start-btn");
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = "Тьютор готовится…";
  $("#home-error").textContent = "";
  try {
    const result = await api("POST", "/api/sessions", {
      mode: state.mode,
      level: $("#level").value,
      topic: $("#topic").value.trim() || null,
    });
    enterChat(result.session, []);
    addTutorMessage(result.tutor_message, true);
  } catch (err) {
    $("#home-error").textContent = err.message;
  } finally {
    btn.disabled = false;
    btn.textContent = label;
  }
}

async function openSession(id) {
  try {
    const detail = await api("GET", `/api/sessions/${id}`);
    if (detail.status === "finished" && detail.report) showReport(detail);
    else enterChat(detail, detail.messages);
  } catch (err) {
    $("#home-error").textContent = err.message;
  }
}

async function deleteSession(id) {
  try {
    await api("DELETE", `/api/sessions/${id}`);
    loadHome();
  } catch (err) {
    $("#home-error").textContent = err.message;
  }
}

function renderHistory(sessions) {
  const list = $("#history-list");
  list.replaceChildren();
  if (sessions.length === 0) {
    list.append(el("li", "empty", "Пока нет тренировок — начни первую!"));
    return;
  }
  for (const s of sessions) {
    const li = el("li");
    const open = el("button", "history-open");
    open.type = "button";
    const info = el("span");
    info.append(el("span", "h-mode", MODE_LABELS[s.mode]), el("span", "h-meta", `${s.level} · ${formatDate(s.created_at)}${s.topic ? " · " + s.topic : ""}`));
    const score =
      s.overall_score !== null
        ? el("span", "h-score", `${s.overall_score} / ${scoreScale(s.mode)}`)
        : el("span", "h-score unfinished", "продолжить →");
    open.append(info, score);
    open.addEventListener("click", () => openSession(s.id));

    const del = el("button", "history-delete", "✕");
    del.type = "button";
    del.title = "Удалить";
    del.setAttribute("aria-label", "Удалить тренировку");
    del.addEventListener("click", () => deleteSession(s.id));
    li.append(open, del);
    list.append(li);
  }
}

function renderMistakes(stats) {
  const box = $("#mistake-stats");
  const recent = $("#recent-mistakes");
  box.replaceChildren();
  recent.replaceChildren();

  const entries = Object.entries(stats.by_category).sort((a, b) => b[1] - a[1]);
  if (entries.length === 0) {
    box.append(el("p", "empty", "Здесь появится статистика твоих ошибок."));
    return;
  }
  const maxCount = entries[0][1];
  for (const [category, count] of entries) {
    const row = el("div", "stat-row");
    const bar = el("div", "stat-bar");
    const fill = el("span");
    fill.style.width = `${(count / maxCount) * 100}%`;
    bar.append(fill);
    row.append(el("span", null, CATEGORY_LABELS[category] || category), bar, el("span", "stat-count", String(count)));
    box.append(row);
  }
  for (const c of stats.recent.slice(0, 6)) {
    const li = el("li");
    li.append(el("del", null, c.original), document.createTextNode(" → "), el("strong", null, c.corrected));
    recent.append(li);
  }
}

async function loadHome() {
  $("#home-error").textContent = "";
  try {
    const [sessions, stats] = await Promise.all([api("GET", "/api/sessions"), api("GET", "/api/stats/mistakes")]);
    renderHistory(sessions);
    renderMistakes(stats);
  } catch (err) {
    $("#home-error").textContent = `Не удалось загрузить историю: ${err.message}`;
  }
}

function goHome() {
  if (state.recording) stopRecording(false);
  stopTimer();
  stopSpeaking();
  state.session = null;
  showScreen("home");
  loadHome();
}

// ---------------------------------------------------------------------------
// Запуск
// ---------------------------------------------------------------------------

function init() {
  for (const card of document.querySelectorAll(".mode-card")) {
    card.addEventListener("click", () => selectMode(card.dataset.mode));
  }
  $("#start-btn").addEventListener("click", startSession);
  $("#back-btn").addEventListener("click", goHome);
  $("#finish-btn").addEventListener("click", finishSession);
  $("#send-btn").addEventListener("click", sendMessage);
  $("#timer-btn").addEventListener("click", onTimerButton);
  $("#mic-btn").addEventListener("click", () => (state.recording ? stopRecording(true) : startRecording()));
  $("#input").addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      sendMessage();
    }
  });

  // Настройки озвучки
  const toggle = $("#tts-toggle");
  const rate = $("#tts-rate");
  toggle.checked = tts.enabled;
  rate.value = String(tts.rate);
  toggle.addEventListener("change", () => {
    tts.enabled = toggle.checked;
    localStorage.setItem("tts", tts.enabled ? "on" : "off");
    if (!tts.enabled) stopSpeaking();
  });
  rate.addEventListener("input", () => {
    tts.rate = parseFloat(rate.value);
    localStorage.setItem("ttsRate", rate.value);
  });
  if (!tts.supported) toggle.disabled = true;

  if (!SpeechRecognition) {
    const warning = $("#speech-warning");
    warning.hidden = false;
    warning.textContent =
      "Этот браузер не умеет распознавать речь. Открой приложение в Google Chrome или Microsoft Edge — или печатай ответы.";
    $("#mic-btn").disabled = true;
    setMicStatus("");
  }

  loadHome();
}

init();
