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
    this.out = new Float32Array(${VOICE.frameSamples}); this.at = 0; }
  process([[input]]) {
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

/** What this device can do, checked before anything is downloaded. */
async function checkDevice() {
  const testing = window.askDavidVoiceTest; // set only by the automated tests
  if (!navigator.mediaDevices?.getUserMedia || !window.AudioWorkletNode) return { reason: "This browser can't use a microphone here." };
  const phone = navigator.userAgentData?.mobile || /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
  if (phone) return { reason: "Voice needs more memory than phones and tablets allow." };
  if (navigator.deviceMemory && navigator.deviceMemory < 4) return { reason: "Voice needs at least 4 GB of memory." };
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" }).catch(() => null);
  if (!adapter) return { reason: "Voice needs a browser with WebGPU, such as a recent Chrome, Edge or Safari." };
  if (!testing && (adapter.info?.isFallbackAdapter || adapter.isFallbackAdapter)) return { reason: "Voice needs a graphics chip, and this browser isn't using one." };
  return {
    supported: true,
    device: testing?.device || "webgpu",
    compact: adapter.features.has("shader-f16"),
    gpu: [adapter.info?.vendor, adapter.info?.architecture, adapter.info?.description].filter(Boolean).join(" ") || "unknown",
  };
}

function downloadMb(compact) {
  const { speechDetector, transcriber, speaker, compactSpeaker } = VOICE.models;
  return speechDetector.megabytes + transcriber.megabytes + (compact ? compactSpeaker : speaker).megabytes + VOICE.runtimeMegabytes;
}

/**
 * Remembers which voice files passed the checks on this device. The note sits in
 * the same browser storage as the models, so clearing one clears the other. It
 * holds no visitor data. New model versions or a new graphics chip start fresh.
 */
const READY_NOTE = "/ask-david-voice-ready";
const readyFor = (device) => JSON.stringify([Object.values(VOICE.models).map((m) => [m.id, m.revision, m.files]), device.gpu]);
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
       <p>An AI with a stock voice, not David's. It runs in your browser: your audio never leaves this device. Your words are sent as text to be answered, and this site doesn't save them.</p>
       <p>First use downloads about ${downloadMb(device.compact)} MB, then your browser keeps it.</p>
       <div class="cb-voice-row"><button type="button" class="cb-action-btn" data-do="start">Download and start</button>
       <button type="button" class="cb-voice-plain" data-do="cancel">Not now</button></div>`
    );
    find("start").onclick = start;
    find("cancel").onclick = closeCard;
    find("start").focus();
  }

  function offerDeviceVoice(reason) {
    // Only voices stored on the device: others send the text to a vendor.
    const local = window.speechSynthesis?.getVoices().find((v) => v.localService && /^en/i.test(v.lang));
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
    const voice = reading && window.speechSynthesis?.getVoices().find((v) => v.localService && /^en/i.test(v.lang));
    if (!voice) return;
    const words = new SpeechSynthesisUtterance(text.replace(/\[\[[^\]]*\]\]|[*_`]/g, ""));
    words.voice = voice;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(words);
  }

  function drawControls() {
    card(
      `<div class="cb-voice-row"><span class="cb-voice-light" aria-hidden="true"></span>
       <span class="cb-voice-status" role="status">Starting…</span>
       <button type="button" class="cb-voice-stop" data-do="stop">Stop voice</button></div>
       <progress max="100" value="0" aria-label="Voice download"></progress>
       <ul class="cb-voice-parts" hidden></ul>
       <details class="cb-voice-timing" hidden><summary>Speed of each turn</summary><div data-timing><p>Ask something to see the timing.</p></div>
       <div class="cb-voice-row"><button type="button" class="cb-voice-plain" data-do="test">Run speed test (${VOICE.speedTestQuestions.length} questions)</button>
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
    list.innerHTML = [speechDetector, transcriber, speaker]
      .map((m) => `<li data-model="${m.id}"><strong>${m.job}</strong> <span>${sizes[m.id]} MB</span><p>${m.does} Model: ${m.name}.</p></li>`)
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

  // --- starting and stopping ---
  async function start() {
    const mine = ++attempt;
    const current = () => mine === attempt;
    running = true;
    chat.button.setAttribute("aria-pressed", "true");
    chat.hideChips();
    drawControls();
    try {
      context = new AudioContext({ latencyHint: "interactive" });
      await context.resume();
      status("Waiting for microphone permission…");
      // Ask first, so nobody downloads hundreds of megabytes and then says no.
      (await openMicrophone()).getTracks().forEach((t) => t.stop());
      if (!current()) return;
      if (!models) await loadModels(current);
      if (!current()) return;
      await connectMicrophone();
      if (!current()) return releaseMicrophone();
      player = new Player(context);
      session = new VoiceSession({
        messages: chat.messages(),
        transcribe: (audio) => models.run("transcribe", { audio }, [audio.buffer]),
        ask: (messages, options) => askService(chat.endpoint, messages, options),
        speak: (text) => models.run("speak", { text }),
        dropQueued: () => models.dropSpeech(),
        resetDetector: () => detector.run("resetDetector"),
        player,
        onChange,
      });
      chat.messagesEl.setAttribute("aria-live", "off"); // the answer is already being spoken
      box.querySelector(".cb-voice-timing").hidden = false;
      drawTiming();
      status("Listening. Ask me about David.", "on");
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
            : "Voice couldn't start on this device."
      );
    }
  }

  async function loadModels(current) {
    const saved = await savedVoice(device);
    if (!current()) return;
    const { speechDetector, transcriber, speaker, compactSpeaker } = VOICE.models;
    let total = downloadMb(device.compact);
    let fullVoiceMb = 0; // set if the compact voice fails its check here
    const sizes = { [speechDetector.id]: speechDetector.megabytes, [transcriber.id]: transcriber.megabytes, [speaker.id]: (device.compact ? compactSpeaker : speaker).megabytes };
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
        if (saved || sum >= total - VOICE.runtimeMegabytes - 3) return settingUp("Downloaded. Setting it up on your computer…");
        box.querySelector("progress").value = (sum / total) * 100;
        status(`Downloading the voice: ${Math.round(sum)} of about ${total} MB`);
      }
      if (type === "testing") {
        showPart(transcriber.id, "Testing", true);
        showPart(speaker.id, "Testing", true);
        settingUp("Testing: it silently says a sentence, then checks that it understood itself. This can take half a minute.");
      }
      if (type === "fullVoice") {
        fullVoiceMb = speaker.megabytes;
        total += fullVoiceMb;
        showPart(transcriber.id, "Ready", false);
        showPart(speaker.id, "Getting a clearer version", true);
        status("The small voice didn't sound right on this computer. Getting the full one…");
      }
    };
    const newDetector = new SpeechWorker("detector", onNews);
    const newModels = new SpeechWorker("models", onNews);
    detector = newDetector;
    models = newModels;
    if (saved) settingUp("");
    else status("Starting the download…");
    try {
      const [, ready] = await Promise.all([detector.run("loadDetector").then(() => current() && showPart(speechDetector.id, "Ready", false)), models.run("loadModels", { compact: device.compact, device: device.device, saved })]);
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

  async function connectMicrophone() {
    box.querySelector("progress").hidden = true;
    stream = await openMicrophone();
    stream.getAudioTracks()[0].onended = () => {
      stop();
      offerDeviceVoice("The microphone was disconnected.");
    };
    const code = URL.createObjectURL(new Blob([MICROPHONE_CODE], { type: "text/javascript" }));
    await context.audioWorklet.addModule(code);
    URL.revokeObjectURL(code);
    microphone = new AudioWorkletNode(context, "microphone", { numberOfOutputs: 0 });
    microphone.port.onmessage = ({ data }) => testing || hear(data);
    context.createMediaStreamSource(stream).connect(microphone);
  }

  function hear(frame) {
    const listener = session;
    const time = performance.now();
    detector?.run("detect", { frame }).then((probability) => listener?.onFrame(frame, probability, time), () => {});
  }

  function releaseMicrophone() {
    stream?.getTracks().forEach((t) => ((t.onended = null), t.stop()));
    microphone?.disconnect();
    stream = microphone = null;
  }

  function stop() {
    window.speechSynthesis?.cancel();
    if (!running) return;
    attempt++;
    running = testing = false;
    releaseMicrophone();
    session?.stop();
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
    if (e.type === "state" && LABELS[e.state]) status(...LABELS[e.state]);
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
      date: new Date().toISOString(), browser: navigator.userAgent, graphics: device.gpu, cores: navigator.hardwareConcurrency, voiceFiles, setupMs,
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
  return { open, stop, readAloud, results, hush: () => (window.speechSynthesis?.cancel(), session?.hush()) };
}
