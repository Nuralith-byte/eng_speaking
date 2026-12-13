"use strict";

/*
 * Фронтенд без фреймворков.
 * - Распознавание речи: Web Speech API (SpeechRecognition) — встроено в Chrome и Edge.
 * - Озвучка ответов: speechSynthesis — встроено во все современные браузеры.
 * - Всё остальное — запросы к нашему FastAPI (/api/...).
 */

const $ = (selector) => document.querySelector(selector);

const MODE_LABELS = { general: "General Speaking", academic: "Academic Speaking (IELTS)" };
// ---------------------------------------------------------------------------
// Язык интерфейса (RU / EN). Тексты в HTML помечены data-i18n="ключ".
// ---------------------------------------------------------------------------

const I18N = {
  ru: {
    tts: "Озвучка", rate: "Скорость",
    homeTitle: "Потренируем разговорный английский",
    homeLead: "Выбери режим, нажми на микрофон и говори. Тьютор ответит голосом, а под каждой твоей репликой появится разбор ошибок.",
    generalDesc: "Живой разговор на бытовые темы: хобби, планы, еда, путешествия. Учит говорить свободно и поддерживать беседу.",
    academicDesc: "Симуляция IELTS Speaking: вопросы Part 1, карточка Part 2 с таймером, дискуссия Part 3 и оценка в баллах band.",
    level: "Твой уровень", lvlA2: "A2 — начальный", lvlB1: "B1 — средний", lvlB2: "B2 — выше среднего", lvlC1: "C1 — продвинутый",
    topic: "Тема (необязательно)", topicPh: "например: travel, technology, my city",
    chooseMode: "Выбери режим", start: "Начать: {mode}", preparing: "Тьютор готовится…",
    history: "История тренировок", mistakes: "Мои частые ошибки",
    noSessions: "Пока нет тренировок — начни первую!", continue: "продолжить →",
    delete: "Удалить", deleteSession: "Удалить тренировку",
    noMistakes: "Здесь появится статистика твоих ошибок.", historyFailed: "Не удалось загрузить историю: {error}",
    back: "← На главную", finish: "Завершить и оценить", grading: "Оцениваю…",
    cueHead: "IELTS Part 2 — карточка задания",
    inputPh: "Нажми на микрофон и говори по-английски — или напечатай ответ", send: "Отправить",
    saveVoice: "Запись голоса",
    micIdle: "Нажми, чтобы говорить", micListening: "Слушаю… Нажми ещё раз, чтобы отправить",
    micStart: "Начать говорить", micStop: "Остановить и отправить",
    micDenied: "Нет доступа к микрофону — разреши его в настройках браузера",
    micNetwork: "Распознавание речи недоступно: нужен интернет и браузер Chrome или Edge",
    micError: "Микрофон не сработал ({error}). Открой сайт в Google Chrome или Microsoft Edge",
    voiceUnsupported: "На этом устройстве нельзя одновременно распознавать речь и записывать голос — запись выключена",
    noSpeech: "Этот браузер не умеет распознавать речь. Открой приложение в Google Chrome или Microsoft Edge — или печатай ответы.",
    thinking: "Тьютор думает…",
    prep: "Подготовка", prepStart: "Начать подготовку (1 мин)", ready: "Я готов — говорить",
    talk: "Говори", timeUp: "Время вышло", done: "Готово",
    listen: "▶ Прослушать", myVoice: "▶ Мой голос",
    noErrors: "Ошибок не найдено", better: "Как сказать естественнее", phrases: "Полезные фразы",
    speechMeta: "{words} слов · {seconds} с · {wpm} слов/мин",
    cat_grammar: "Грамматика", cat_vocabulary: "Лексика", cat_naturalness: "Естественность", cat_coherence: "Связность",
    reportTitle: "Итоги тренировки", reportSub: "{mode} · уровень {level} · {date}",
    bandLabel: "IELTS band (по тексту)", outOf10: "из 10",
    stAnswers: "ответов", stWords: "слов сказано", stAvg: "слов в среднем ответе", stWpm: "слов в минуту",
    summary: "Общий вывод", strengths: "Сильные стороны", weaknesses: "Над чем поработать",
    topMistakes: "Типичные ошибки", vocab: "Слова и фразы для запоминания", nextSteps: "Что делать дальше",
    transcript: "Весь диалог с разбором", newSession: "Новая тренировка",
    serverError: "Ошибка сервера ({status})",
  },
  en: {
    tts: "Voice", rate: "Speed",
    homeTitle: "Let's practise spoken English",
    homeLead: "Pick a mode, tap the microphone and speak. The tutor answers out loud, and every reply you give gets a breakdown of your mistakes.",
    generalDesc: "A relaxed chat about everyday topics: hobbies, plans, food, travel. Builds fluency and confidence in conversation.",
    academicDesc: "IELTS Speaking simulation: Part 1 questions, a Part 2 cue card with a timer, a Part 3 discussion and a band score.",
    level: "Your level", lvlA2: "A2 — elementary", lvlB1: "B1 — intermediate", lvlB2: "B2 — upper-intermediate", lvlC1: "C1 — advanced",
    topic: "Topic (optional)", topicPh: "e.g. travel, technology, my city",
    chooseMode: "Choose a mode", start: "Start: {mode}", preparing: "The tutor is getting ready…",
    history: "Practice history", mistakes: "My common mistakes",
    noSessions: "No sessions yet — start your first one!", continue: "continue →",
    delete: "Delete", deleteSession: "Delete session",
    noMistakes: "Your mistake statistics will appear here.", historyFailed: "Couldn't load history: {error}",
    back: "← Home", finish: "Finish and get feedback", grading: "Grading…",
    cueHead: "IELTS Part 2 — cue card",
    inputPh: "Tap the microphone and speak English — or type your answer", send: "Send",
    saveVoice: "Record my voice",
    micIdle: "Tap to speak", micListening: "Listening… Tap again to send",
    micStart: "Start speaking", micStop: "Stop and send",
    micDenied: "No microphone access — allow it in your browser settings",
    micNetwork: "Speech recognition is unavailable: you need internet and Chrome or Edge",
    micError: "The microphone didn't work ({error}). Open the site in Google Chrome or Microsoft Edge",
    voiceUnsupported: "This device can't recognise speech and record your voice at the same time — recording is off",
    noSpeech: "This browser can't recognise speech. Open the app in Google Chrome or Microsoft Edge — or type your answers.",
    thinking: "The tutor is thinking…",
    prep: "Preparation", prepStart: "Start preparing (1 min)", ready: "I'm ready — speak",
    talk: "Speak", timeUp: "Time's up", done: "Done",
    listen: "▶ Listen", myVoice: "▶ My voice",
    noErrors: "No mistakes found", better: "A more natural way to say it", phrases: "Useful phrases",
    speechMeta: "{words} words · {seconds} s · {wpm} wpm",
    cat_grammar: "Grammar", cat_vocabulary: "Vocabulary", cat_naturalness: "Naturalness", cat_coherence: "Coherence",
    reportTitle: "Session results", reportSub: "{mode} · level {level} · {date}",
    bandLabel: "IELTS band (text-based)", outOf10: "out of 10",
    stAnswers: "answers", stWords: "words spoken", stAvg: "words per answer", stWpm: "words per minute",
    summary: "Summary", strengths: "Strengths", weaknesses: "What to work on",
    topMistakes: "Typical mistakes", vocab: "Words and phrases to learn", nextSteps: "Next steps",
    transcript: "Full conversation with feedback", newSession: "New session",
    serverError: "Server error ({status})",
  },
};

let lang = localStorage.getItem("lang") || (navigator.language.startsWith("ru") ? "ru" : "en");

/** Текст интерфейса по ключу: t("start", {mode: "..."}) */
function t(key, vars = {}) {
  const text = (I18N[lang] && I18N[lang][key]) || I18N.ru[key] || key;
  return text.replace(/\{(\w+)\}/g, (_, name) => String(vars[name] ?? ""));
}

function categoryLabel(category) {
  return I18N[lang]["cat_" + category] || category;
}

/** Переводит всё, что помечено data-i18n / data-i18n-placeholder. */
function applyStaticTexts() {
  document.documentElement.lang = lang;
  for (const node of document.querySelectorAll("[data-i18n]")) node.textContent = t(node.dataset.i18n);
  for (const node of document.querySelectorAll("[data-i18n-placeholder]")) node.placeholder = t(node.dataset.i18nPlaceholder);
  $("#lang-btn").textContent = lang === "ru" ? "EN" : "RU";
  $("#lang-btn").title = lang === "ru" ? "Switch to English" : "Переключить на русский";
}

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

/**
 * Ключ этого браузера. Создаётся один раз и хранится в localStorage.
 * Сервер по нему отличает «твои» тренировки от чужих: каждый видит только свою историю.
 * Если очистить данные сайта или открыть его на другом устройстве, история будет новой.
 */
function getClientId() {
  let id = localStorage.getItem("clientId");
  if (!id) {
    id = crypto.randomUUID
      ? crypto.randomUUID()
      : Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
    localStorage.setItem("clientId", id);
  }
  return id;
}

/** Запрос к нашему API. При ошибке бросает Error с понятным сообщением. */
async function api(method, url, body) {
  const options = { method, headers: { "X-Client-Id": getClientId() } };
  if (body !== undefined) {
    options.headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(body);
  }
  // Сервер объясняет ошибки на языке интерфейса
  if (method === "POST") url += (url.includes("?") ? "&" : "?") + "lang=" + lang;
  const res = await fetch(url, options);
  if (res.status === 204) return null;
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* ответ не JSON */
  }
  if (!res.ok) {
    let message = t("serverError", { status: res.status });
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
  return new Date(iso).toLocaleString(lang === "en" ? "en-GB" : "ru-RU", {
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

/**
 * iPhone (Safari) разрешает сайту говорить, только если первая фраза запущена прямо
 * в обработчике нажатия. Ответ тьютора приходит позже, поэтому при первом нажатии
 * на странице произносим «пустую» фразу — после этого озвучка работает.
 */
function unlockSpeech() {
  if (!tts.supported || tts.unlocked) return;
  const silent = new SpeechSynthesisUtterance(" ");
  silent.volume = 0;
  speechSynthesis.speak(silent);
  tts.unlocked = true;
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
  mic.setAttribute("aria-label", state.recording ? t("micStop") : t("micStart"));
  if (state.recording) setMicStatus(t("micListening"));
  else if (!state.busy) setMicStatus(SpeechRecognition ? t("micIdle") : "");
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
    const harmless = event.error === "no-speech" || event.error === "aborted";
    if (!harmless && (voice.recorder || voice.stream)) {
      // Скорее всего, телефон не даёт микрофон сразу двоим: распознаванию и записи.
      // Выключаем запись — распознавание важнее (onend перезапустит его).
      voice.cancel();
      voice.setEnabled(false);
      $("#voice-toggle").checked = false;
      $("#speech-warning").hidden = false;
      $("#speech-warning").textContent = t("voiceUnsupported");
      return;
    }
    if (event.error === "not-allowed" || event.error === "service-not-allowed") {
      stopRecording(false);
      setMicStatus(t("micDenied"));
    } else if (event.error === "network") {
      stopRecording(false);
      setMicStatus(t("micNetwork"));
    } else if (!harmless) {
      stopRecording(false);
      setMicStatus(t("micError", { error: event.error }));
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
  voice.start();
  updateMicUi();
}

/** Выключить микрофон. send=true — сразу отправить распознанный текст. */
function stopRecording(send = true) {
  const recognition = rec.instance;
  state.recording = false;
  rec.instance = null;
  updateMicUi();
  if (!recognition) return;
  voice.stop();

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
// Запись своего голоса (MediaRecorder), чтобы потом себя послушать.
// Распознавание речи браузера звук не сохраняет, поэтому пишем его параллельно.
// Записи живут только в памяти вкладки: на сервер они не отправляются
// и пропадают после перезагрузки страницы.
// ---------------------------------------------------------------------------

const voiceClips = new Map(); // id реплики -> список ссылок на записи

const voice = {
  supported: !!(navigator.mediaDevices && window.MediaRecorder),
  // По умолчанию выключено: на части телефонов запись мешает распознаванию речи.
  enabled: localStorage.getItem("voiceRec") === "on",
  recorder: null,
  stream: null,
  chunks: [],
  draft: [], // записи для реплики, которую ещё не отправили (можно включать микрофон несколько раз)
  stopping: null, // Promise, который выполнится, когда последняя запись сохранится

  setEnabled(on) {
    this.enabled = on;
    localStorage.setItem("voiceRec", on ? "on" : "off");
  },

  async start() {
    if (!this.supported || !this.enabled || this.recorder) return;
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      return; // нет доступа — просто без записи, распознавание продолжит работать
    }
    if (!state.recording) {
      // пока ждали разрешение, микрофон уже выключили
      this.stream.getTracks().forEach((track) => track.stop());
      this.stream = null;
      return;
    }
    const recorder = new MediaRecorder(this.stream);
    this.chunks = [];
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) this.chunks.push(event.data);
    };
    this.recorder = recorder;
    recorder.start();
  },

  /** Остановить запись и положить её в черновик текущей реплики. */
  stop() {
    const recorder = this.recorder;
    if (!recorder) return;
    this.recorder = null;
    this.stopping = new Promise((resolve) => {
      recorder.onstop = () => {
        if (this.chunks.length) {
          const blob = new Blob(this.chunks, { type: recorder.mimeType || "audio/webm" });
          this.draft.push(URL.createObjectURL(blob));
        }
        this.chunks = [];
        resolve();
      };
    });
    recorder.stop();
    this.releaseMic();
  },

  /** Выбросить текущую запись (например, если запись мешает распознаванию). */
  cancel() {
    if (this.recorder) {
      this.recorder.onstop = null;
      this.recorder.stop();
      this.recorder = null;
    }
    this.chunks = [];
    this.releaseMic();
  },

  releaseMic() {
    if (this.stream) this.stream.getTracks().forEach((track) => track.stop());
    this.stream = null;
  },

  /** Забрать записи для отправляемой реплики. */
  async take() {
    if (this.stopping) await this.stopping;
    this.stopping = null;
    const clips = this.draft;
    this.draft = [];
    return clips;
  },

  /** Вернуть записи в черновик, если отправка не удалась. */
  restore(clips) {
    this.draft = clips.concat(this.draft);
  },

  /** Сбросить черновик (ушли со страницы диалога). */
  discard() {
    this.cancel();
    this.draft.forEach((url) => URL.revokeObjectURL(url));
    this.draft = [];
  },
};

let currentAudio = null;

/** Проигрывает записи по очереди (если микрофон включали несколько раз). */
function playClips(clips) {
  stopSpeaking();
  if (currentAudio) currentAudio.pause();
  let index = 0;
  const playNext = () => {
    if (index >= clips.length) return;
    currentAudio = new Audio(clips[index++]);
    currentAudio.onended = playNext;
    currentAudio.play().catch(() => {});
  };
  playNext();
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
  $("#timer-label").textContent = t("prep");
  renderTime(60);
  const btn = $("#timer-btn");
  btn.hidden = false;
  btn.textContent = t("prepStart");
}

function startTalkPhase() {
  timer.phase = "talk";
  $("#timer-label").textContent = t("talk");
  $("#timer-btn").hidden = true;
  startRecording();
  countdown(120, () => {
    timer.phase = null;
    $("#timer-label").textContent = t("timeUp");
    if (state.recording) stopRecording(true);
  });
}

function onTimerButton() {
  if (timer.phase === null) {
    timer.phase = "prep";
    stopSpeaking();
    $("#timer-btn").textContent = t("ready");
    countdown(60, startTalkPhase);
  } else if (timer.phase === "prep") {
    startTalkPhase();
  }
}

function stopTimer() {
  if (timer.phase === null) return;
  clearInterval(timer.id);
  timer.phase = null;
  $("#timer-label").textContent = t("done");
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
  const replay = el("button", "link-btn", t("listen"));
  replay.type = "button";
  replay.addEventListener("click", () => speak(message.text, true));
  wrap.append(replay);
  return wrap;
}

function feedbackNode(message) {
  const box = el("div", "feedback");
  const corrections = message.corrections || [];

  if (corrections.length === 0) box.append(el("div", "ok", t("noErrors")));
  for (const c of corrections) {
    const row = el("div", "corr");
    row.append(el("span", "cat", categoryLabel(c.category)));
    const line = el("div", "corr-line");
    line.append(el("del", null, c.original), el("span", "arrow", "→"), el("ins", null, c.corrected));
    row.append(line, el("div", "expl", c.explanation));
    box.append(row);
  }

  if (message.better_version) {
    const better = el("div", "better");
    better.append(el("div", "label", t("better")), el("div", "better-text", message.better_version));
    const listen = el("button", "link-btn", t("listen"));
    listen.type = "button";
    listen.addEventListener("click", () => speak(message.better_version, true));
    better.append(listen);
    box.append(better);
  }

  if (message.useful_phrases && message.useful_phrases.length) {
    const phrases = el("div", "phrases");
    phrases.append(el("div", "label", t("phrases")));
    const chips = el("div", "chips");
    for (const phrase of message.useful_phrases) chips.append(el("span", "chip", phrase));
    phrases.append(chips);
    box.append(phrases);
  }
  return box;
}

function userNode(message, pending = false, clips = voiceClips.get(message.id)) {
  const wrap = el("div", "msg user" + (pending ? " pending" : ""));
  wrap.append(el("div", "bubble", message.text));
  if (message.speech_seconds) {
    const words = wordCount(message.text);
    const wpm = Math.round(words / (message.speech_seconds / 60));
    wrap.append(
      el("div", "speech-meta", t("speechMeta", { words, seconds: Math.round(message.speech_seconds), wpm }))
    );
  }
  if (clips && clips.length) {
    const play = el("button", "link-btn my-voice", t("myVoice"));
    play.type = "button";
    play.addEventListener("click", () => playClips(clips));
    wrap.append(play);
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
  if (busy) setMicStatus(t("thinking"));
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
  setBusy(true);
  const clips = await voice.take(); // запись голоса к этой реплике (если была)

  const pendingNode = userNode({ text, speech_seconds: speechSeconds }, true, clips);
  const typingNode = el("div", "msg tutor typing");
  typingNode.append(el("div", "bubble", t("thinking")));
  $("#messages").append(pendingNode, typingNode);
  scrollToBottom();

  try {
    const turn = await api("POST", `/api/sessions/${state.session.id}/messages`, {
      text,
      speech_seconds: speechSeconds,
    });
    if (clips.length) voiceClips.set(turn.user_message.id, clips);
    pendingNode.replaceWith(userNode(turn.user_message));
    typingNode.remove();
    setBusy(false);
    addTutorMessage(turn.tutor_message, true);
  } catch (err) {
    pendingNode.remove();
    typingNode.remove();
    $("#input").value = text; // возвращаем текст, чтобы не пришлось говорить заново
    voice.restore(clips); // и запись голоса тоже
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
  $("#finish-btn").textContent = t("grading");
  try {
    const detail = await api("POST", `/api/sessions/${state.session.id}/finish`);
    showReport(detail);
  } catch (err) {
    showChatError(err.message);
  } finally {
    setBusy(false);
    $("#finish-btn").textContent = t("finish");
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
    el("h1", null, t("reportTitle")),
    el("div", "report-sub", t("reportSub", { mode: MODE_LABELS[detail.mode], level: detail.level, date: formatDate(detail.created_at) }))
  );
  root.append(head);

  // Общая оценка + критерии
  const max = scoreScale(detail.mode);
  const scoreCard = el("div", "score-card");
  const overall = el("div", "overall");
  overall.append(
    el("div", "overall-num", String(report.overall_score)),
    el("div", "overall-label", detail.mode === "academic" ? t("bandLabel") : t("outOf10"))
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
    statTile(String(stats.answers ?? "—"), t("stAnswers")),
    statTile(String(stats.total_words ?? "—"), t("stWords")),
    statTile(String(stats.avg_words_per_answer ?? "—"), t("stAvg")),
    statTile(stats.words_per_minute ? String(stats.words_per_minute) : "—", t("stWpm"))
  );
  root.append(statsRow);

  const summary = el("div", "summary");
  summary.append(el("h2", null, t("summary")), el("p", null, report.summary));
  root.append(summary);

  const grid = el("div", "report-grid");
  grid.append(
    listBlock(t("strengths"), report.strengths),
    listBlock(t("weaknesses"), report.weaknesses),
    listBlock(t("topMistakes"), report.top_mistakes),
    listBlock(t("vocab"), report.vocabulary_to_learn)
  );
  root.append(grid, listBlock(t("nextSteps"), report.next_steps));

  if (detail.messages && detail.messages.length) {
    const transcript = el("details", "transcript");
    transcript.append(el("summary", null, t("transcript")));
    const list = el("div", "messages");
    list.append(...detail.messages.map(messageNode));
    transcript.append(list);
    root.append(transcript);
  }

  const actions = el("div", "report-actions");
  const again = el("button", "primary", t("newSession"));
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
  btn.textContent = t("start", { mode: MODE_LABELS[mode] });
}

async function startSession() {
  if (!state.mode) return;
  const btn = $("#start-btn");
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = t("preparing");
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
    list.append(el("li", "empty", t("noSessions")));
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
        : el("span", "h-score unfinished", t("continue"));
    open.append(info, score);
    open.addEventListener("click", () => openSession(s.id));

    const del = el("button", "history-delete", "✕");
    del.type = "button";
    del.title = t("delete");
    del.setAttribute("aria-label", t("deleteSession"));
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
    box.append(el("p", "empty", t("noMistakes")));
    return;
  }
  const maxCount = entries[0][1];
  for (const [category, count] of entries) {
    const row = el("div", "stat-row");
    const bar = el("div", "stat-bar");
    const fill = el("span");
    fill.style.width = `${(count / maxCount) * 100}%`;
    bar.append(fill);
    row.append(el("span", null, categoryLabel(category)), bar, el("span", "stat-count", String(count)));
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
    $("#home-error").textContent = t("historyFailed", { error: err.message });
  }
}

function goHome() {
  if (state.recording) stopRecording(false);
  voice.discard();
  stopTimer();
  stopSpeaking();
  state.session = null;
  showScreen("home");
  loadHome();
}

// ---------------------------------------------------------------------------
// Тема и язык
// ---------------------------------------------------------------------------

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  $("#theme-btn").textContent = theme === "dark" ? "☀️" : "🌙";
  $("#theme-btn").title = theme === "dark" ? "Light theme" : "Dark theme";
}

function toggleTheme() {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  localStorage.setItem("theme", next);
  applyTheme(next);
}

/** Переключить язык и перерисовать то, что сейчас на экране. */
function toggleLanguage() {
  lang = lang === "ru" ? "en" : "ru";
  localStorage.setItem("lang", lang);
  applyStaticTexts();
  if (state.mode) selectMode(state.mode);
  if (!$("#screen-home").hidden) loadHome();
  else if (!$("#screen-report").hidden && state.session) showReport(state.session);
  else if (!$("#screen-chat").hidden) rerenderChat();
}

async function rerenderChat() {
  updateMicUi();
  if (state.busy || !state.session) return;
  const draft = $("#input").value;
  try {
    const detail = await api("GET", `/api/sessions/${state.session.id}`);
    $("#messages").replaceChildren(...detail.messages.map(messageNode));
  } catch {
    /* не страшно: старые реплики останутся на прежнем языке */
  }
  $("#input").value = draft;
  if (timer.phase === null && !$("#cue-card").hidden) resetTimer();
}

// ---------------------------------------------------------------------------
// Запуск
// ---------------------------------------------------------------------------

function init() {
  document.addEventListener("click", unlockSpeech, true);
  document.addEventListener("touchend", unlockSpeech, true);
  applyStaticTexts();
  applyTheme(document.documentElement.dataset.theme);
  $("#theme-btn").addEventListener("click", toggleTheme);
  $("#lang-btn").addEventListener("click", toggleLanguage);

  const voiceToggle = $("#voice-toggle");
  voiceToggle.checked = voice.supported && voice.enabled;
  voiceToggle.disabled = !voice.supported;
  voiceToggle.addEventListener("change", () => voice.setEnabled(voiceToggle.checked));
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
    warning.textContent = t("noSpeech");
    $("#mic-btn").disabled = true;
    setMicStatus("");
  }

  loadHome();
}

init();
