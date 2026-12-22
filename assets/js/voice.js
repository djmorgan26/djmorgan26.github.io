/* ============================================================
   Ask David voice: the browser side.
   Asks permission, downloads the speech models, connects the microphone and
   speaker to VoiceSession, and draws the voice controls.
   Audio is handled entirely in this browser. Only the transcribed words are
   sent, to the same service that answers typed questions.
   ============================================================ */
import { VOICE } from "./ask-david-config.js";
import { VoiceSession } from "./voice-session.js";

/** Runs in the audio thread: turns microphone sound into 32 ms, 16 kHz slices. */
const MICROPHONE_CODE = `
registerProcessor("microphone", class extends AudioWorkletProcessor {
  constructor() { super(); this.step = sampleRate / ${VOICE.sampleRate}; this.need = this.step; this.sum = 0; this.used = 0;
    this.out = new Float32Array(${VOICE.frameSamples}); this.at = 0;
    this.port.onmessage = () => (this.closed = true); }
  process([[input]]) {
    if (this.closed) return false;
    if (!input) return true;
    for (const sample of input) {
      let left = 1; // average each stretch of samples, so any device rate works
      while (left > 0) {
        const take = Math.min(left, this.need - this.used);
        this.sum += sample * take; this.used += take; left -= take;
        if (this.used >= this.need - 1e-9) {
          this.out[this.at++] = this.sum / this.used; this.sum = 0; this.used = 0;
          if (this.at === this.out.length) { this.port.postMessage(this.out); this.out = new Float32Array(${VOICE.frameSamples}); this.at = 0; }
        }
      }
    }
    return true;
  }
});`;

/** A worker whose jobs return promises. */
class SpeechWorker {
  constructor(name, onNews) {
    this.worker = new Worker(new URL("./voice-worker.js", import.meta.url), { type: "module", name });
    this.waiting = new Map();
    this.nextId = 1;
    this.worker.onmessage = ({ data }) => {
      if (data.id === undefined) return onNews(data); // download progress and setup steps
      const job = this.waiting.get(data.id);
      this.waiting.delete(data.id);
      if (data.type === "failure") job?.reject(new Error(data.message));
      else job?.resolve(data.result);
    };
    this.worker.onerror = (e) => this.close(new Error(e.message || "worker_failed"));
  }
  run(type, data = {}, transfer = []) {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.waiting.set(id, { resolve, reject, type });
      this.worker.postMessage({ ...data, type, id }, transfer);
    });
  }
  dropSpeech() {
    for (const [id, job] of this.waiting) if (job.type === "speak") this.worker.postMessage({ type: "drop", id });
  }
  close(reason = new Error("closed")) {
    this.worker.terminate();
    for (const job of this.waiting.values()) job.reject(reason);
    this.waiting.clear();
  }
}

class Player {
  constructor(context) {
    this.context = context;
    this.volume = context.createGain();
    this.volume.connect(context.destination);
    this.delay = (context.outputLatency || context.baseLatency || 0) * 1000;
  }
  play({ audio, rate }) {
    const buffer = this.context.createBuffer(1, audio.length, rate);
    buffer.copyToChannel(audio, 0);
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.connect(this.volume);
    this.volume.gain.cancelScheduledValues(0);
    this.volume.gain.value = 1;
    let finish;
    const ended = new Promise((resolve) => (finish = resolve));
    source.onended = finish;
    this.current = { source, duration: buffer.duration, at: this.context.currentTime };
    source.start();
    // Count the moment sound leaves the speaker, not the moment we asked for it.
    return { started: new Promise((r) => setTimeout(r, this.delay)), ended };
  }
  quieter() {
    this.volume.gain.setTargetAtTime(0.25, this.context.currentTime, 0.02);
  }
  normal() {
    this.volume.gain.setTargetAtTime(1, this.context.currentTime, 0.05);
  }
  stop() {
    const { current } = this;
    this.current = null;
    if (!current) return 0;
    const played = (this.context.currentTime - current.at - this.delay / 1000) / current.duration;
    try {
      current.source.stop();
    } catch {}
    return played;
  }
}

/** Voices on the device itself. Others would send the text to a vendor. */
async function deviceVoices() {
  const speech = window.speechSynthesis;
  if (!speech) return null;
  if (!speech.getVoices().length) await Promise.race([new Promise((r) => speech.addEventListener?.("voiceschanged", r, { once: true })), wait(1000)]);
  const english = speech.getVoices().filter((v) => /^en/i.test(v.lang));
  const local = english.filter((v) => v.localService);
  if (!local.length) return null;
  // Phones list novelty voices first, so take a high-quality or default one, or let the device choose.
  const best = local.find((v) => /premium|enhanced|natural/i.test(`${v.name} ${v.voiceURI}`) && /^en[-_]US/i.test(v.lang));
  return { voice: best || local.find((v) => v.default) || (local.length < english.length ? local[0] : null) };
}
function utterance(text, { voice }) {
  const words = new SpeechSynthesisUtterance(text);
  words.lang = voice?.lang || "en-US";
  if (voice) words.voice = voice;
  return words;
}

/** Plays answers with the device's own voice. Same shape as Player. */
class DevicePlayer {
  constructor(voices, onPlay) {
    Object.assign(this, { voices, onPlay });
  }
  play({ text }) {
    this.onPlay();
    const words = utterance(text, this.voices);
    const current = (this.current = { words, text, reached: 0, at: performance.now() }); // kept, or Safari may forget to report the end
    const started = new Promise((resolve, reject) => {
      const failed = () => reject(Object.assign(new Error("device_voice_failed"), { stage: "speech" }));
      const timer = setTimeout(failed, 4000);
      words.onstart = () => (clearTimeout(timer), (current.at = performance.now()), resolve());
      words.addEventListener("error", failed);
    });
    const ended = new Promise((resolve) => {
      words.addEventListener("end", resolve);
      words.addEventListener("error", resolve);
      setTimeout(resolve, 6000 + text.length * 150); // in case the end is never reported
    });
    words.onboundary = (e) => (current.reached = e.charIndex);
    window.speechSynthesis.speak(words);
    return { started, ended };
  }
  quieter() {}
  normal() {}
  stop() {
    const { current } = this;
    this.current = null;
    window.speechSynthesis.cancel();
    if (!current) return 0;
    // Not every device reports its position; people speak about 14 characters a second.
    return (current.reached || ((performance.now() - current.at) / 1000) * 14) / current.text.length;
  }
}

/** What this device can do, checked before anything is downloaded. */
async function checkDevice() {
  const testing = window.askDavidVoiceTest; // set only by the automated tests
  if (!navigator.mediaDevices?.getUserMedia || !window.AudioWorkletNode) return { reason: "This browser can't use a microphone here." };
  const phone = navigator.userAgentData?.mobile || /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
  if (navigator.deviceMemory && navigator.deviceMemory < 4) return { reason: "Voice needs at least 4 GB of memory." };
  const light = async (reason) => {
    const voices = await deviceVoices();
    return voices ? { supported: true, light: true, voices, gpu: "not used" } : { reason };
  };
  if (phone) return light("Voice needs a built-in English voice, and this browser doesn't offer one.");
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" }).catch(() => null);
  if (!adapter) return light("Voice needs a browser with WebGPU, such as a recent Chrome, Edge or Safari.");
  if (!testing && (adapter.info?.isFallbackAdapter || adapter.isFallbackAdapter)) return light("Voice needs a graphics chip, and this browser isn't using one.");
  return {
    supported: true,
    device: testing?.device || "webgpu",
    compact: adapter.features.has("shader-f16"),
    gpu: [adapter.info?.vendor, adapter.info?.architecture, adapter.info?.description].filter(Boolean).join(" ") || "unknown",
  };
}

function downloadMb({ compact, light }) {
  const { speechDetector, transcriber, speaker, compactSpeaker, lightTranscriber } = VOICE.models;
  if (light) return speechDetector.megabytes + lightTranscriber.megabytes + VOICE.lightRuntimeMegabytes;
  return speechDetector.megabytes + transcriber.megabytes + (compact ? compactSpeaker : speaker).megabytes + VOICE.runtimeMegabytes;
}

/**
 * Remembers which voice files passed the checks on this device. The note sits in
 * the same browser storage as the models, so clearing one clears the other. It
 * holds no visitor data. New model versions or a new graphics chip start fresh.
 */
const READY_NOTE = "/ask-david-voice-ready";
const readyFor = (device) => JSON.stringify([Object.values(VOICE.models).map((m) => [m.id, m.revision, m.files]), device.gpu, !!device.light]);
async function savedVoice(device) {
  const note = await caches.open("ask-david-voice").then((c) => c.match(READY_NOTE)).then((r) => r?.json()).catch(() => null);
  return note?.readyFor === readyFor(device) ? note.voiceFiles : null;
}
async function rememberVoice(device, voiceFiles) {
  const note = Response.json({ readyFor: readyFor(device), voiceFiles });
  await caches.open("ask-david-voice").then((c) => c.put(READY_NOTE, note)).catch(() => {}); // without it, the card just shows again
}

/** Reads the answer stream, handing over one sentence at a time. */
async function askService(endpoint, messages, { signal, onFirstWords, onSentence }) {
  const timer = new AbortController();
  const timeout = setTimeout(() => timer.abort(), VOICE.answerTimeoutMs);
  const abort = () => timer.abort();
  signal.addEventListener("abort", abort);
  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages: messages.slice(-16), mode: "voice" }),
      signal: timer.signal,
    });
    if (!res.ok || !/event-stream/.test(res.headers.get("Content-Type") || "")) {
      const { message } = await res.json().catch(() => ({}));
      throw Object.assign(new Error(`answer_${res.status}`), { visitorMessage: message });
    }
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";
    let first = true;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (first) onFirstWords();
      first = false;
      const lines = (buffer + value).split("\n");
      buffer = lines.pop();
      for (const line of lines) {
        if (!line.startsWith("data: {")) continue;
        const { response, error } = JSON.parse(line.slice(6));
        if (response) onSentence(response);
        if (error) throw new Error(error);
      }
    }
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener("abort", abort);
  }
}

const DOWNLOAD_FAILED = /fetch|load failed|load file|network/i; // each browser words it differently
const rank = (values, share) => [...values].sort((a, b) => a - b)[Math.max(0, Math.ceil(values.length * share) - 1)];
const seconds = (ms) => (ms === undefined ? "–" : (ms / 1000).toFixed(2) + " s");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export function createVoice(chat) {
  const { box } = chat;
  let device = null;
  let detector, models, context, player, session, stream, microphone;
  let running = false;
  let attempt = 0; // changes when the visitor stops, so late steps give up
  let testing = false; // the speed test feeds recorded questions instead of the mic
  let reading = false; // device voice reads typed answers aloud
  let hearingBubble, answerBubble, answerText = "";
  let voiceFiles = "";
  let setupMs = {};
  let screenLock = null;
  let firstSound = null; // called when the microphone delivers its first sound
  let dropQuestion = false; // the question on screen was abandoned before any answer
  const turns = [];
  const interruptions = [];

  // --- drawing ---
  function card(html) {
    box.innerHTML = html;
    box.hidden = false;
    chat.scrollDown();
    return (name) => box.querySelector(`[data-do="${name}"]`);
  }
  function closeCard() {
    box.hidden = true;
    box.innerHTML = "";
    chat.button.focus();
  }
  function status(text, live = "") {
    const el = box.querySelector(".cb-voice-status");
    if (!el || el.textContent === text) return;
    el.textContent = text;
    box.querySelector(".cb-voice-light").className = `cb-voice-light ${live}`;
  }

  async function open() {
    if (running) return stop();
    device ||= await checkDevice();
    if (!device.supported) return offerDeviceVoice(device.reason);
    // Already agreed to and downloaded: go straight to listening.
    if (models || (await savedVoice(device))) return start();
    const find = card(
      `<p><strong>Talk with Ask David</strong></p>
       <p>An AI with ${device.light ? "your device's built-in voice" : "a stock voice, not David's"}. It runs in your browser: your audio never leaves this device. Your words are sent as text to be answered, and this site doesn't save them.</p>
       <p>First use downloads about ${downloadMb(device)} MB, then your browser keeps it.${device.light ? " On mobile data, you may want to wait for Wi-Fi." : ""}</p>
       <div class="cb-voice-row"><button type="button" class="cb-action-btn" data-do="start">Download and start</button>
       <button type="button" class="cb-voice-plain" data-do="cancel">Not now</button></div>`
    );
    find("start").onclick = start;
    find("cancel").onclick = closeCard;
    find("start").focus();
  }

  let readingVoices = null;
  async function offerDeviceVoice(reason) {
    const local = (readingVoices = await deviceVoices());
    if (running) return;
    const find = card(
      `<p>${chat.escapeHtml(reason)} You can keep typing.</p><div class="cb-voice-row">` +
        (local ? `<button type="button" class="cb-action-btn" data-do="read" aria-pressed="${reading}">${reading ? "Stop reading aloud" : "Read answers aloud"}</button>` : "") +
        `<button type="button" class="cb-voice-plain" data-do="cancel">Close</button></div>`
    );
    if (local)
      find("read").onclick = () => {
        reading = !reading;
        window.speechSynthesis.cancel();
        closeCard();
        chat.focusInput();
      };
    find("cancel").onclick = closeCard;
    box.querySelector("button").focus();
  }

  function readAloud(text) {
    if (!reading || !readingVoices) return;
    const words = utterance(text.replace(/\[\[[^\]]*\]\]|[*_`]/g, ""), readingVoices);
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(words);
  }

  function drawControls() {
    card(
      `<div class="cb-voice-row"><span class="cb-voice-light" aria-hidden="true"></span>
       <span class="cb-voice-status" role="status">Starting…</span>
       <button type="button" class="cb-voice-plain" data-do="tap" hidden></button>
       <button type="button" class="cb-voice-stop" data-do="stop">Stop voice</button></div>
       <progress max="100" value="0" aria-label="Voice download"></progress>
       <ul class="cb-voice-parts" hidden></ul>
       <details class="cb-voice-timing" hidden><summary>Speed of each turn</summary><div data-timing><p>Ask something to see the timing.</p></div>
       <div class="cb-voice-row"><button type="button" class="cb-voice-plain" data-do="test"${device.light ? " hidden" : ""}>Run speed test (${VOICE.speedTestQuestions.length} questions)</button>
       <button type="button" class="cb-voice-plain" data-do="copy">Copy results</button></div>
       <p><a href="/ask-david/">How it works</a></p></details>`
    )("stop").onclick = () => {
      stop();
      chat.button.focus();
    };
    box.querySelector('[data-do="test"]').onclick = speedTest;
    box.querySelector('[data-do="copy"]').onclick = copyResults;
    box.querySelector('[data-do="stop"]').focus();
  }

  function drawTiming() {
    const el = box.querySelector("[data-timing]");
    if (!el || !turns.length) return;
    const firsts = turns.map((t) => t.firstAudio);
    const row = (t, i) => `<tr><th scope="row">${i}</th>${["endOfSpeech", "transcribed", "firstWords", "firstAudio", "total"].map((k) => `<td>${seconds(t[k])}</td>`).join("")}</tr>`;
    el.innerHTML =
      `<p>Seconds after you stop talking. First sound: median ${seconds(rank(firsts, 0.5))} (target ${seconds(VOICE.targets.medianMs)}), p95 ${seconds(rank(firsts, 0.95))} (target ${seconds(VOICE.targets.p95Ms)}), ${turns.length} turn${turns.length > 1 ? "s" : ""}.` +
      (interruptions.length ? ` Slowest stop when interrupted: ${Math.round(Math.max(...interruptions))} ms (target ${VOICE.targets.interruptMs} ms).` : "") +
      `</p><table><thead><tr><th scope="col">Turn</th><th scope="col">Pause noticed</th><th scope="col">Transcribed</th><th scope="col">Model starts</th><th scope="col">First sound</th><th scope="col">Total</th></tr></thead><tbody>` +
      turns.map((t, i) => row(t, i + 1)).slice(-5).join("") + `</tbody></table>`;
  }

  /** One card for each speech model: what it does, and how far along it is. */
  function drawParts(sizes) {
    const { speechDetector, transcriber, speaker } = VOICE.models;
    const list = box.querySelector(".cb-voice-parts");
    const deviceSpeaker = { id: speaker.id, job: speaker.job, does: "Answers are read by your device's own voice.", ready: true };
    list.innerHTML = [speechDetector, transcriber, device.light ? deviceSpeaker : speaker]
      .map((m) => `<li data-model="${m.id}"><strong>${m.job}</strong> <span>${m.ready ? "Ready" : `${sizes[m.id]} MB`}</span><p>${m.does}${m.name ? ` Model: ${m.name}.` : ""}</p></li>`)
      .join("");
    list.hidden = false;
    chat.scrollDown();
    return (id, text, active) => {
      const part = [...list.children].find((li) => li.dataset.model === id);
      if (!part) return;
      part.querySelector("span").textContent = text;
      part.classList.toggle("on", active);
    };
  }

  /** Phones: one large button whose job depends on the moment. */
  function tapButton(label, action) {
    const button = box.querySelector('[data-do="tap"]');
    if (!button) return;
    button.hidden = !label;
    button.textContent = label || "";
    button.onclick = action || null;
  }

  // --- starting and stopping ---
  async function start() {
    const mine = ++attempt;
    const current = () => mine === attempt;
    running = true;
    chat.button.setAttribute("aria-pressed", "true");
    chat.hideChips();
    drawControls();
    try {
      if (device.light) {
        // iPhones only allow speech that began with a tap, so begin with a silent one.
        const silent = utterance(" ", device.voices);
        silent.volume = 0;
        window.speechSynthesis.speak(silent);
      }
      context = new AudioContext({ latencyHint: "interactive" });
      if (device.light) context.resume(); // iPhones may never answer this; listenAgain checks for real sound
      else await context.resume();
      keepScreenOn(current);
      status("Waiting for microphone permission…");
      // Ask first, so nobody downloads hundreds of megabytes and then says no.
      (await openMicrophone()).getTracks().forEach((t) => t.stop());
      if (!current()) return;
      for (const pause of [...VOICE.downloadRetrySeconds, null]) {
        if (models || !current()) break;
        try {
          await loadModels(current);
        } catch (err) {
          // Busy host, weak signal, or a phone that switched app. Finished files are kept.
          if (pause === null || !DOWNLOAD_FAILED.test(err.message) || !current()) throw err;
          status("The download was interrupted. Trying again…");
          await visible();
          await wait(pause * 1000);
        }
      }
      await visible(); // never open the microphone in the background
      if (!current()) return;
      if (!device.light) await connectMicrophone(current);
      if (!current()) return;
      // Phones can't cancel their own voice from the microphone, so it is off while they speak.
      player = device.light ? new DevicePlayer(device.voices, () => (releaseMicrophone(), audioMode("playback"))) : new Player(context);
      session = new VoiceSession({
        messages: chat.messages(),
        transcribe: (audio) => models.run("transcribe", { audio }, [audio.buffer]),
        ask: (messages, options) => askService(chat.endpoint, messages, options),
        speak: device.light ? async (text) => ({ text }) : (text) => models.run("speak", { text }),
        dropQueued: () => models.dropSpeech(),
        liveTranscript: !device.light,
        splitFirstSentence: !device.light,
        resetDetector: () => detector.run("resetDetector"),
        player,
        onChange,
      });
      chat.messagesEl.setAttribute("aria-live", "off"); // the answer is already being spoken
      box.querySelector(".cb-voice-timing").hidden = false;
      drawTiming();
      if (device.light) await listenAgain();
      else status(...LABELS.listening);
    } catch (err) {
      if (!current()) return;
      stop();
      const denied = err.name === "NotAllowedError" || err.name === "NotFoundError";
      console.warn("Voice could not start:", err);
      offerDeviceVoice(
        denied
          ? "Voice needs your microphone. You can allow it in your browser's site settings."
          : err.message === "too_slow"
            ? "This device is too slow for a smooth voice conversation."
            : DOWNLOAD_FAILED.test(err.message)
              ? "The voice download isn't available right now. Please try again in a few minutes."
              : "Voice couldn't start on this device."
      );
    }
  }

  async function loadModels(current) {
    const saved = await savedVoice(device);
    if (!current()) return;
    const { speechDetector, transcriber, speaker, compactSpeaker, lightTranscriber } = VOICE.models;
    let total = downloadMb(device);
    let fullVoiceMb = 0; // set if the compact voice fails its check here
    const sizes = { [speechDetector.id]: speechDetector.megabytes, [transcriber.id]: (device.light ? lightTranscriber : transcriber).megabytes, [speaker.id]: (device.compact ? compactSpeaker : speaker).megabytes };
    const loaded = {};
    const showPart = saved ? () => {} : drawParts(sizes);
    const settingUp = (text) => {
      box.querySelector("progress").removeAttribute("value"); // moving bar: no honest percentage from here
      status(saved ? "Loading the saved voice…" : text);
    };
    const onNews = ({ type, model, loadedMb }) => {
      if (!current()) return;
      if (type === "progress") {
        loaded[model] = loadedMb;
        const compactMb = fullVoiceMb && model === speaker.id ? compactSpeaker.megabytes : 0;
        const size = fullVoiceMb && model === speaker.id ? fullVoiceMb : sizes[model];
        const got = Math.max(0, Math.round(loadedMb - compactMb));
        const finished = got >= size * 0.97;
        showPart(model, finished ? "Downloaded" : `${got} of ${size} MB`, !finished);
        const sum = Object.values(loaded).reduce((x, y) => x + y, 0);
        if (saved || sum >= total - (device.light ? VOICE.lightRuntimeMegabytes : VOICE.runtimeMegabytes) - 3) return settingUp("Downloaded. Setting it up on your device…");
        box.querySelector("progress").value = (sum / total) * 100;
        status(`Downloading the voice: ${Math.round(sum)} of about ${total} MB`);
      }
      if (type === "testing") {
        showPart(transcriber.id, "Testing", true);
        if (device.light) return settingUp("Downloaded. Testing the speed on this device…");
        showPart(speaker.id, "Testing", true);
        settingUp("Testing: it silently says a sentence, then checks that it understood itself. This can take half a minute.");
      }
      if (type === "fullVoice") {
        fullVoiceMb = speaker.megabytes;
        total += fullVoiceMb;
        showPart(transcriber.id, "Ready", false);
        showPart(speaker.id, "Getting a clearer version", true);
        status("The small voice didn't sound right on this device. Getting the full one…");
      }
    };
    const newModels = new SpeechWorker(device.light ? "light" : "models", onNews);
    const newDetector = device.light ? newModels : new SpeechWorker("detector", onNews);
    detector = newDetector;
    models = newModels;
    if (saved) settingUp("");
    else status("Starting the download…");
    try {
      const [, ready] = await Promise.all([detector.run("loadDetector").then(() => current() && showPart(speechDetector.id, "Ready", false)), device.light ? models.run("loadLight", { saved }) : models.run("loadModels", { compact: device.compact, device: device.device, saved })]);
      ({ voiceFiles, setupMs } = ready);
      if (ready.slowness > VOICE.maxSlowness && !window.askDavidVoiceTest) throw new Error("too_slow");
      if (!saved) await rememberVoice(device, voiceFiles);
    } catch (err) {
      // Finished files stay in the browser's cache, so trying again is quick.
      newDetector.close();
      newModels.close();
      if (models === newModels) models = detector = null;
      throw err;
    }
    if (current()) box.querySelector("progress").hidden = box.querySelector(".cb-voice-parts").hidden = true;
  }

  function openMicrophone() {
    // Echo cancellation stops the assistant from hearing itself through the speakers.
    return navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
  }

  const visible = async () => {
    while (document.hidden) await new Promise((r) => document.addEventListener("visibilitychange", r, { once: true }));
  };

  /** A phone that locks itself mid-answer would end the conversation. */
  async function keepScreenOn(current) {
    if (!device.light) return;
    const lock = await navigator.wakeLock?.request("screen").catch(() => null);
    if (current()) screenLock = lock;
    else lock?.release();
  }

  /** A short, quiet tone: your turn. Useful when not looking at the screen. */
  function chime() {
    const tone = context.createOscillator();
    const volume = context.createGain();
    const now = context.currentTime;
    tone.frequency.setValueAtTime(660, now);
    tone.frequency.setValueAtTime(880, now + 0.07);
    volume.gain.setValueAtTime(0.05, now);
    volume.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
    tone.connect(volume).connect(context.destination);
    tone.start(now);
    tone.stop(now + 0.2);
  }

  /** Tells Safari what the sound is for, so answers use the loudspeaker at full volume. */
  function audioMode(type) {
    if (device.light && navigator.audioSession) navigator.audioSession.type = type;
  }

  async function connectMicrophone(current) {
    box.querySelector("progress").hidden = true;
    audioMode("play-and-record");
    const opened = await openMicrophone();
    if (!current()) return opened.getTracks().forEach((t) => t.stop());
    stream = opened;
    stream.getAudioTracks()[0].onended = () => {
      stop();
      offerDeviceVoice("The microphone was disconnected.");
    };
    if (!context.microphoneReady) {
      const code = URL.createObjectURL(new Blob([MICROPHONE_CODE], { type: "text/javascript" }));
      await context.audioWorklet.addModule(code);
      URL.revokeObjectURL(code);
      if (!current()) return;
      context.microphoneReady = true;
    }
    microphone = new AudioWorkletNode(context, "microphone", { numberOfOutputs: 0 });
    microphone.port.onmessage = ({ data }) => {
      firstSound?.(true);
      firstSound = null;
      if (!testing) hear(data);
    };
    microphone.source = context.createMediaStreamSource(stream);
    microphone.source.connect(microphone);
  }

  /**
   * Phones: open the microphone, at the start and after every answer. "Listening"
   * appears only once sound really arrives. If the phone blocks it, one tap
   * starts over with fresh audio, because phones trust taps.
   */
  async function listenAgain({ fresh = false } = {}) {
    const mine = attempt;
    const current = () => mine === attempt && running;
    status("One moment…");
    tapButton();
    try {
      if (fresh) {
        context.close().catch(() => {});
        context = new AudioContext({ latencyHint: "interactive" });
      }
      context.resume();
      await connectMicrophone(current);
      if (!current()) return;
      const heard = new Promise((r) => (firstSound = r));
      if (!(await Promise.race([heard, wait(VOICE.microphoneTimeoutMs)]))) throw new Error("microphone_silent");
      if (!current() || session?.state !== "listening") return;
      status(...LABELS.listening);
      chime();
    } catch (err) {
      if (!current()) return;
      console.warn("The microphone did not open:", err);
      releaseMicrophone();
      status("Your phone paused the microphone.");
      tapButton("Keep talking", () => listenAgain({ fresh: true }));
    }
  }

  function hear(frame) {
    const listener = session;
    const time = performance.now();
    detector?.run("detect", { frame }).then((probability) => listener?.onFrame(frame, probability, time), () => {});
  }

  function releaseMicrophone() {
    stream?.getTracks().forEach((t) => ((t.onended = null), t.stop()));
    if (microphone) {
      // End it fully: a leftover one would mix silence into the next question.
      microphone.port.onmessage = null;
      microphone.port.postMessage("close");
      microphone.source.disconnect();
    }
    stream = microphone = null;
  }

  function stop() {
    window.speechSynthesis?.cancel();
    if (!running) return;
    attempt++;
    running = testing = false;
    releaseMicrophone();
    session?.stop();
    screenLock?.release().catch(() => {});
    screenLock = null;
    context?.close().catch(() => {});
    if (!session && models) {
      // Stopped mid-download: end it now. Finished files stay cached.
      detector?.close();
      models.close();
      models = detector = null;
    }
    session = context = null;
    hearingBubble?.remove();
    hearingBubble = answerBubble = null;
    chat.button.setAttribute("aria-pressed", "false");
    chat.messagesEl.setAttribute("aria-live", "polite");
    box.hidden = true;
    box.innerHTML = "";
  }

  // --- what the conversation reports ---
  const LABELS = {
    listening: ["Listening. Ask me about David.", "on"],
    hearing: ["Listening…", "on"],
    thinking: ["Thinking…", "on"],
    speaking: ["Speaking. Talk to interrupt.", "on speaking"],
  };
  function onChange(e) {
    if (e.type === "state" && LABELS[e.state]) {
      status(...LABELS[e.state]);
      if (device.light && running) {
        if (e.state === "speaking") status("Speaking", "on speaking");
        if (e.state === "speaking") tapButton("Interrupt", () => session.hush());
        else if (e.state === "hearing") tapButton("Done", () => (session.finishNow(), tapButton()));
        else tapButton();
        if (e.state === "listening" && !stream) listenAgain();
      }
    }
    if (e.type === "hearing") {
      hearingBubble ||= chat.addBubble("user", "");
      hearingBubble.classList.add("cb-hearing");
      hearingBubble.textContent = e.text;
      chat.scrollDown();
    }
    if (e.type === "ignored") {
      hearingBubble?.remove();
      hearingBubble = null;
      if (e.echo) status("I heard my own voice. Headphones will help.", "on");
    }
    if (e.type === "question") {
      dropQuestion = false;
      hearingBubble ||= chat.addBubble("user", "");
      hearingBubble.classList.remove("cb-hearing");
      hearingBubble.textContent = e.text;
      answerBubble = null;
      answerText = "";
    }
    if (e.type === "answer") {
      answerBubble ||= chat.addBubble("bot", "");
      answerText += e.text;
      answerBubble.innerHTML = chat.renderBot(answerText);
      chat.scrollDown();
    }
    if (e.type === "interrupted") {
      if (e.stoppedAfter !== null) interruptions.push(e.stoppedAfter);
      if (e.spoken && answerBubble) answerBubble.innerHTML = chat.renderBot(e.spoken) + '<p class="cb-cut">Interrupted</p>';
      if (!e.spoken) answerBubble?.remove();
      dropQuestion = !e.spoken;
      // Nothing was said yet: keep the bubble and add to the same question.
      if (e.spoken) hearingBubble = null;
      answerBubble = null;
      drawTiming();
    }
    if (e.type === "state" && e.state === "listening") {
      // Words that never became a question, or a question dropped unanswered, don't stay on screen.
      if (dropQuestion || hearingBubble?.classList.contains("cb-hearing")) hearingBubble?.remove();
      hearingBubble = null;
      dropQuestion = false;
    }
    if (e.type === "timing") {
      turns.push(e.timing);
      drawTiming();
    }
    if (e.type === "error") {
      const fallback = { speech: "I couldn't say that aloud, but the answer is above.", transcription: "I couldn't make that out. Please try again, or type it." };
      chat.addBubble("bot", chat.renderBot(e.message || fallback[e.stage] || "I couldn't reach the assistant. Please try again, or type your question."));
      hearingBubble = answerBubble = null;
    }
    if (e.type === "idle") {
      stop();
      chat.addBubble("bot", chat.renderBot("I turned voice off because it was quiet. Select the microphone to start again."));
    }
  }

  // --- speed test: spoken questions, fed in at normal speed, through the real path ---
  async function speedTest() {
    if (testing || !session) return;
    const mine = session;
    testing = true;
    box.querySelector('[data-do="test"]').disabled = true;
    mine.hush();
    turns.length = 0;
    const quiet = () => new Float32Array(VOICE.frameSamples);
    for (const question of VOICE.speedTestQuestions) {
      const sound = await models.run("speak", { text: question }).catch(() => null);
      if (!sound || session !== mine) break;
      const step = sound.rate / VOICE.sampleRate;
      const audio = Float32Array.from({ length: Math.floor(sound.audio.length / step) }, (_, i) => sound.audio[Math.floor(i * step)]);
      const before = turns.length;
      const frameMs = (VOICE.frameSamples / VOICE.sampleRate) * 1000;
      const began = performance.now();
      for (let n = 0; session === mine && turns.length === before && performance.now() - began < 45000; n++) {
        const at = n * VOICE.frameSamples;
        const frame = quiet();
        frame.set(audio.subarray(at, at + VOICE.frameSamples));
        hear(frame);
        await wait(Math.max(0, began + (n + 1) * frameMs - performance.now()));
      }
    }
    testing = false;
    const button = box.querySelector('[data-do="test"]');
    if (button) button.disabled = false;
  }

  function results() {
    const firsts = turns.map((t) => t.firstAudio);
    return {
      date: new Date().toISOString(), browser: navigator.userAgent, graphics: device.gpu, light: !!device.light, cores: navigator.hardwareConcurrency, voiceFiles, setupMs,
      turns: turns.length, medianFirstSoundMs: Math.round(rank(firsts, 0.5)), p95FirstSoundMs: Math.round(rank(firsts, 0.95)),
      medianByStageMs: Object.fromEntries(["endOfSpeech", "transcriptionTook", "transcribed", "firstWords", "firstAudio", "total"].map((k) => [k, Math.round(rank(turns.map((t) => t[k]), 0.5))])),
      interruptionStopMs: interruptions.map(Math.round),
    };
  }
  async function copyResults() {
    const button = box.querySelector('[data-do="copy"]');
    if (!turns.length) return void (button.textContent = "Ask something first");
    await navigator.clipboard.writeText(JSON.stringify(results(), null, 2)).then(() => (button.textContent = "Copied"), () => (button.textContent = "Copy was blocked"));
  }

  window.addEventListener("pagehide", stop);
  document.addEventListener("visibilitychange", () => document.hidden && device?.light && session && stop()); // a phone's microphone never stays on in the background; a download may continue
  return { open, stop, readAloud, results, hush: () => (window.speechSynthesis?.cancel(), session?.hush()) };
}
