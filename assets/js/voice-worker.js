/* ============================================================
   Ask David voice: runs the speech models off the main thread.
   voice.js starts it twice: once as "detector" (is someone talking?) and
   once as "models" (speech to text, text to speech), so a long sentence being
   generated never delays noticing an interruption. On phones, one worker named
   "light" does both jobs to save memory: nothing is generated there.
   Audio comes in and goes out as messages. This file makes no request with it.
   ============================================================ */
import { AutoModel, AutoTokenizer, KokoroTTS, StyleTextToSpeech2Model, Tensor, env, pipeline } from "./voice-models.js";
import { VOICE } from "./ask-david-config.js";
import { correctNames, sameWords } from "./voice-session.js";

env.allowLocalModels = false;
if (self.name === "light") {
  // The default engine includes graphics support. Safari's engine needs gigabytes to
  // compile it, which closes the page on an iPhone. The plain one is also half the size.
  const engine = env.backends.onnx.wasm;
  engine.wasmPaths = { mjs: engine.wasmPaths.mjs.replace(".asyncify", ""), wasm: engine.wasmPaths.wasm.replace(".asyncify", "") };
}
const { speechDetector, transcriber, speaker, compactSpeaker, lightTranscriber } = VOICE.models;

let detector, detectorState, detectorContext;
let transcribe, voice;
const dropped = new Set(); // speech requests that were interrupted
let queue = Promise.resolve();

/** Adds up each model's files, because they arrive separately. */
const files = new Map();
function onProgress(p) {
  if (p.status !== "progress") return;
  files.set(`${p.name} ${p.file}`, p.loaded);
  const loaded = [...files].filter(([file]) => file.startsWith(`${p.name} `)).reduce((sum, [, bytes]) => sum + bytes, 0);
  self.postMessage({ type: "progress", model: p.name, loadedMb: loaded / 1e6 });
}

async function loadDetector() {
  detector = await AutoModel.from_pretrained(speechDetector.id, {
    revision: speechDetector.revision, config: { model_type: "custom" }, dtype: speechDetector.files, device: "wasm", progress_callback: onProgress,
  });
  resetDetector();
  await detectSpeech(new Float32Array(VOICE.frameSamples)); // warm up
  resetDetector();
}
function resetDetector() {
  detectorState = new Tensor("float32", new Float32Array(2 * 1 * 128), [2, 1, 128]);
  detectorContext = new Float32Array(64);
}
async function detectSpeech(frame) {
  // Silero expects the last 64 samples of the previous frame in front of this one.
  const input = new Float32Array(64 + frame.length);
  input.set(detectorContext);
  input.set(frame, 64);
  detectorContext = frame.slice(-64);
  const out = await detector({
    input: new Tensor("float32", input, [1, input.length]),
    sr: new Tensor("int64", BigInt64Array.from([BigInt(VOICE.sampleRate)]), []),
    state: detectorState,
  });
  detectorState = out.stateN;
  return out.output.data[0];
}

async function loadSpeaker(dtype, device) {
  const shared = { revision: speaker.revision, progress_callback: onProgress };
  const [model, tokenizer] = await Promise.all([
    StyleTextToSpeech2Model.from_pretrained(speaker.id, { ...shared, dtype, device }),
    AutoTokenizer.from_pretrained(speaker.id, shared),
  ]);
  return new KokoroTTS(model, tokenizer);
}

async function toText(audio) {
  // About 6.5 tokens a second of speech is the model's own guide; it stops runaway repeats.
  const seconds = audio.length / VOICE.sampleRate;
  const { text } = await transcribe(audio, { max_new_tokens: Math.max(8, Math.ceil(seconds * 6.5)) });
  return correctNames(text.trim());
}

async function toSpeech(text) {
  const { audio, sampling_rate: rate } = await voice.generate(text, { voice: VOICE.stockVoice });
  return { audio, rate };
}

/** Speaks a known sentence silently and reads it back. Also warms up both models. */
async function soundCheck() {
  const { audio, rate } = await toSpeech(VOICE.soundCheck);
  const step = rate / VOICE.sampleRate;
  const heard = await toText(Float32Array.from({ length: Math.floor(audio.length / step) }, (_, i) => audio[Math.floor(i * step)]));
  return sameWords(heard, VOICE.soundCheck) >= 0.7;
}

/** `saved` names the voice files that already passed the checks on this device. */
async function loadModels({ compact, device, saved }) {
  const setupMs = {}; // includes download time; shown in "Copy results"
  let last = performance.now();
  const mark = (step) => ((setupMs[step] = Math.round(performance.now() - last)), (last = performance.now()));
  transcribe = await pipeline("automatic-speech-recognition", transcriber.id, {
    revision: transcriber.revision, dtype: transcriber.files, device, progress_callback: onProgress,
  });
  mark("transcriber");
  let used = saved || (compact ? compactSpeaker.files : speaker.files);
  voice = await loadSpeaker(used, device);
  mark("speaker");
  self.postMessage({ type: "testing" });
  let clear = await soundCheck(); // even with saved files: it warms up both models
  mark("soundCheck");
  if (!clear && used !== speaker.files) {
    // Some graphics chips garble the compact voice. Use the full one instead.
    self.postMessage({ type: "fullVoice" });
    await voice.model.dispose();
    used = speaker.files;
    voice = await loadSpeaker(used, device);
    self.postMessage({ type: "testing" });
    clear = await soundCheck();
    mark("fullVoice");
  }
  if (!clear) throw new Error("sound_check_failed");
  if (saved === used) return { voiceFiles: used, slowness: 0, setupMs }; // speed was checked the first time
  // Speech must be made faster than it is played, or every answer would stutter.
  const { audio, rate } = await toSpeech(VOICE.soundCheck);
  mark("speedCheck");
  return { voiceFiles: used, slowness: setupMs.speedCheck / 1000 / (audio.length / rate), setupMs };
}

/** Phones: only speech to text. The page speaks with the device's own voice. */
async function loadLight({ saved }) {
  const began = performance.now();
  transcribe = await pipeline("automatic-speech-recognition", transcriber.id, {
    revision: transcriber.revision, dtype: lightTranscriber.files, device: "wasm", progress_callback: onProgress,
  });
  self.postMessage({ type: "testing" });
  const seconds = 3;
  const sound = Float32Array.from({ length: seconds * VOICE.sampleRate }, () => (Math.random() - 0.5) * 0.02);
  if (!saved) await toText(sound); // the first run is always slower
  const testing = performance.now();
  await toText(sound);
  const took = performance.now() - testing;
  return { voiceFiles: lightTranscriber.files, slowness: took / 1000 / seconds, setupMs: { total: Math.round(performance.now() - began), test: Math.round(took) } };
}

const jobs = {
  loadLight,
  loadDetector,
  loadModels,
  resetDetector: async () => resetDetector(),
  detect: ({ frame }) => detectSpeech(frame),
  transcribe: ({ audio }) => toText(audio),
  speak: async ({ text, id }) => (dropped.delete(id) ? null : toSpeech(text)),
};

self.onmessage = ({ data }) => {
  if (data.type === "drop") return void dropped.add(data.id); // skip it if it hasn't started
  // One job at a time, in order: the models share one graphics queue.
  queue = queue.then(async () => {
    try {
      const result = await jobs[data.type](data);
      self.postMessage({ type: "result", id: data.id, result }, result?.audio ? [result.audio.buffer] : []);
    } catch (err) {
      self.postMessage({ type: "failure", id: data.id, message: String(err?.message || err) });
    }
  });
};
