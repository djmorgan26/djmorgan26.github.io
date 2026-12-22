/**
 * Browser tests for the chat widget and its voice controls: npm run test:browser
 *
 * The real page code runs in Chromium. The speech models, the microphone sound
 * and the answer service are stand-ins, so this needs no network or graphics
 * chip. (Run `npx playwright install chromium` once if it asks.)
 */
import http from "node:http";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import { VOICE } from "../../assets/js/ask-david-config.js";
const { speechDetector, transcriber, speaker } = VOICE.models;
const { chromium } = createRequire(import.meta.url)("playwright");

const page_ = (voice) => `<!doctype html><html lang="en"><head><title>t</title><link rel="stylesheet" href="/assets/css/main.css"><link rel="stylesheet" href="/assets/css/chatbot.css"></head>
<body><main>Page</main><div id="chatbot-root" data-endpoint="/chat" data-voice="${voice}"></div><script src="/assets/js/chatbot.js" defer></script></body></html>`;

// Loud sound counts as speech; transcripts and voices are canned.
const FAKE_WORKER = `
self.onmessage = async ({ data }) => {
  const reply = (result) => self.postMessage({ type: "result", id: data.id, result });
  if (data.type === "loadModels" && self.name === "models" && FAIL) return self.postMessage({ type: "failure", id: data.id, message: FAIL });
  if (data.type === "loadLight") { for (const model of Object.keys(LOADED)) self.postMessage({ type: "progress", model, loadedMb: 30 }); return setTimeout(() => reply({ voiceFiles: "light", slowness: SLOWNESS }), DELAY); }
  if (data.type === "loadModels") { for (const [model, loadedMb] of Object.entries(LOADED)) self.postMessage({ type: "progress", model, loadedMb }); if (TESTING) self.postMessage({ type: "testing" }); if (CLEARER) { self.postMessage({ type: "fullVoice" }); self.postMessage({ type: "progress", model: Object.keys(LOADED).at(-1), loadedMb: CLEARER }); } return setTimeout(() => reply({ voiceFiles: "fake", slowness: SLOWNESS }), DELAY); }
  if (data.type === "detect") return reply(Math.max(...data.frame) > 0.05 ? 0.95 : 0.01);
  if (data.type === "transcribe") return reply(HEARD);
  if (data.type === "speak") return reply({ audio: new Float32Array(24000 * 3).fill(0.01), rate: 24000 });
  if (data.type !== "drop") reply(null);
};`;

const server = http.createServer((q, s) => {
  const path = q.url.split("?")[0];
  const file = new URL("../.." + path, import.meta.url);
  if (path === "/" || path === "/off") return s.writeHead(200, { "content-type": "text/html" }).end(page_(path === "/"));
  if (!path.startsWith("/assets/") || !existsSync(file)) return s.writeHead(404).end();
  s.writeHead(200, { "content-type": path.endsWith(".css") ? "text/css" : "text/javascript" }).end(readFileSync(file));
});
await new Promise((r) => server.listen(0, r));
const base = `http://localhost:${server.address().port}`;
const browser = await chromium.launch();

const PHONE = { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) Mobile/15E148", viewport: { width: 390, height: 844 } };
/** A stand-in for the phone's own voice: each sentence takes `ms`, and it records what was said and whether the microphone was open. */
const fakeDeviceVoice = (ms) => {
  const said = (window.said = []);
  let now = null;
  window.SpeechSynthesisUtterance = class extends EventTarget { constructor(text) { super(); this.text = text; } };
  const speech = Object.assign(new EventTarget(), {
    getVoices: () => [{ lang: "en-US", localService: true, default: true }],
    speak(u) {
      if (!u.text.trim()) return;
      now = u;
      said.push({ text: u.text, micOpen: (window.micTracks || []).some((t) => t.readyState === "live") });
      setTimeout(() => u.onstart?.(), 20);
      setTimeout(() => now === u && u.dispatchEvent(new Event("end")), ms);
    },
    cancel: () => (now = null),
  });
  Object.defineProperty(window, "speechSynthesis", { value: speech });
};

async function open({ path = "/", mic = "allowed", loadedMb = { [transcriber.id]: 50 }, modelTesting = false, clearer = null, deviceVoiceMs = 0, gpu = true, fail = "", failTimes = Infinity, slowness = 0.1, delay = 50, heard = "What does David do?", testing = true, answer, ...options } = {}) {
  const context = await browser.newContext(options);
  await context.addInitScript(({ mic, gpu, testing, clearer }) => {
    if (testing) window.askDavidVoiceTest = { device: "fake" };
    Object.defineProperty(navigator, "gpu", { value: gpu ? { requestAdapter: async () => ({ features: new Set(clearer ? ["shader-f16"] : []), info: { vendor: "fake" } }) } : undefined });
    window.micTracks = [];
    window.micRequests = 0;
    navigator.mediaDevices.getUserMedia = async () => {
      window.micRequests++;
      if (mic === "denied") throw new DOMException("no", "NotAllowedError");
      const c = (window.fakeMic ||= new AudioContext());
      await c.resume();
      const tone = c.createOscillator(), level = c.createGain(), out = c.createMediaStreamDestination();
      level.gain.value = 0;
      tone.connect(level).connect(out);
      tone.start();
      window.talk = (on) => (level.gain.value = on ? 0.5 : 0);
      window.micTracks.push(...out.stream.getTracks());
      return out.stream;
    };
  }, { mic, gpu, testing, clearer });
  if (deviceVoiceMs) await context.addInitScript(fakeDeviceVoice, deviceVoiceMs);
  const page = await context.newPage();
  const requests = [];
  const asked = [];
  let workers = 0; // two start for each attempt
  page.on("request", (r) => requests.push(new URL(r.url()).pathname));
  await context.route("**/voice-worker.js", (r) => r.fulfill({ contentType: "text/javascript", body: `const FAIL=${JSON.stringify(workers++ < failTimes * 2 ? fail : "")}, SLOWNESS=${slowness}, DELAY=${delay}, LOADED=${JSON.stringify(loadedMb)}, TESTING=${modelTesting}, CLEARER=${clearer}, HEARD=${JSON.stringify(heard)};${FAKE_WORKER}` }));
  await context.route("**/chat", (r) => {
    asked.push(r.request().postDataJSON());
    if (answer) return r.fulfill(answer);
    return r.fulfill({ contentType: "text/event-stream", body: 'data: {"response":"David works at AT&T. "}\n\ndata: {"response":"He builds platforms for engineers."}\n\ndata: [DONE]\n\n' });
  });
  await page.goto(base + path);
  await page.click(".cb-launcher");
  await page.waitForFunction(() => document.activeElement?.classList.contains("cb-input"));
  return { page, requests, asked, context };
}
async function startVoice(t, { firstTime = true } = {}) {
  await t.page.click(".cb-mic");
  if (firstTime) await t.page.click("[data-do=start]");
  await t.page.waitForFunction(() => /^Listening/.test(document.querySelector(".cb-voice-status")?.textContent), null, { timeout: 8000 });
}
async function say(page, ms = 600) {
  await page.evaluate(() => window.talk(true));
  await page.waitForTimeout(ms);
  await page.evaluate(() => window.talk(false));
}
const state = (page, pattern) => page.waitForFunction((p) => new RegExp(p).test(document.querySelector(".cb-voice-status")?.textContent), pattern, { timeout: 8000 });
async function typedChatWorks({ page }) {
  await page.fill(".cb-input", "What does he do?");
  await page.press(".cb-input", "Enter");
  await page.waitForFunction(() => /AT&T/.test(document.querySelector(".cb-msg.bot:last-child")?.textContent), null, { timeout: 5000 });
}

const tests = {
  "the normal page loads no voice code and never touches the microphone": async () => {
    const t = await open();
    await typedChatWorks(t);
    assert.ok(!t.requests.some((r) => /voice|ask-david-config/.test(r)), t.requests.join());
    assert.equal(await t.page.evaluate(() => window.micRequests), 0);
    return t;
  },
  "the off switch removes the microphone button and leaves chat working": async () => {
    const t = await open({ path: "/off" });
    assert.equal(await t.page.locator(".cb-mic").count(), 0);
    await typedChatWorks(t);
    return t;
  },
  "size and AI notice come before any download or microphone request": async () => {
    const t = await open();
    await t.page.click(".cb-mic");
    await t.page.waitForSelector("[data-do=start]");
    const card = await t.page.locator(".cb-voice").innerText();
    assert.match(card, /AI with a stock voice/);
    assert.match(card, /\d{3} MB/);
    assert.ok(!t.requests.some((r) => /voice-worker/.test(r)));
    assert.equal(await t.page.evaluate(() => window.micRequests), 0);
    return t;
  },
  "a spoken question is transcribed, answered aloud and timed": async () => {
    const t = await open();
    await startVoice(t);
    await say(t.page);
    await state(t.page, "^Speaking");
    assert.deepEqual([t.asked[0].mode, t.asked[0].messages[0].content], ["voice", "What does David do?"]);
    await state(t.page, "^Listening");
    assert.equal(await t.page.locator("[data-timing] tbody tr").count(), 1);
    assert.ok(!(await t.page.evaluate(() => sessionStorage.getItem("cb_msgs") || "")).includes("What does David do?"));
    return t;
  },
  "interrupting stops the voice in time and keeps only what was heard": async () => {
    const t = await open();
    await startVoice(t);
    await say(t.page);
    await state(t.page, "^Speaking");
    await t.page.waitForTimeout(1200);
    await say(t.page);
    await t.page.waitForSelector(".cb-cut");
    const heard = await t.page.locator(".cb-msg:has(.cb-cut)").innerText();
    assert.ok(!/platforms/.test(heard), heard);
    const ms = Number((await t.page.locator("[data-timing]").textContent()).match(/interrupted: (\d+) ms/)[1]);
    assert.ok(ms <= VOICE.targets.interruptMs, `${ms} ms`);
    await state(t.page, "^Speaking");
    const sent = t.asked[1].messages;
    assert.deepEqual(sent.map((m) => m.role), ["user", "assistant", "user"]);
    assert.ok(!/platforms/.test(sent[1].content));
    return t;
  },
  "clearing the chat also clears what voice remembers": async () => {
    const t = await open();
    await startVoice(t);
    await say(t.page);
    await state(t.page, "^Speaking");
    await t.page.click(".cb-clear");
    await state(t.page, "^Listening");
    await say(t.page);
    await state(t.page, "^Speaking");
    assert.equal(t.asked[1].messages.length, 1);
    return t;
  },
  "stop, and closing the panel, both release the microphone": async () => {
    const t = await open();
    const live = () => t.page.evaluate(() => window.micTracks.filter((x) => x.readyState === "live").length);
    await startVoice(t);
    assert.equal(await live(), 1);
    await t.page.click("[data-do=stop]");
    assert.equal(await live(), 0);
    await startVoice(t, { firstTime: false });
    await t.page.keyboard.press("Escape");
    assert.equal(await live(), 0);
    return t;
  },
  "stopping during the download cancels it, and voice can start again": async () => {
    const t = await open({ delay: 700 });
    await t.page.click(".cb-mic");
    await t.page.click("[data-do=start]");
    await t.page.waitForTimeout(200);
    await t.page.click("[data-do=stop]");
    await t.page.waitForTimeout(900);
    assert.ok(await t.page.locator(".cb-voice").isHidden());
    await startVoice(t);
    return t;
  },
  "the download is only offered once, even after a page change": async () => {
    const t = await open({ delay: 600 });
    await t.page.click(".cb-mic");
    await t.page.click("[data-do=start]");
    await state(t.page, "^Downloading");
    await state(t.page, "^Listening");
    await t.page.reload();
    if (!(await t.page.locator(".cb-mic").isVisible())) await t.page.click(".cb-launcher");
    assert.equal(await t.page.evaluate(() => window.micRequests), 0); // still nothing until a click
    await t.page.click(".cb-mic");
    await state(t.page, "^Loading the saved voice");
    assert.equal(await t.page.locator("[data-do=start]").count(), 0);
    await state(t.page, "^Listening");
    return t;
  },
  "the download shows what each speech model does and how far along it is": async () => {
    const t = await open({ delay: 1500, viewport: { width: 1200, height: 700 } });
    await t.page.click(".cb-mic");
    await t.page.click("[data-do=start]");
    await state(t.page, "^Downloading");
    const part = (m) => t.page.locator(`[data-model="${m.id}"]`);
    for (const m of [speechDetector, transcriber, speaker]) assert.match(await part(m).innerText(), new RegExp(`${m.job}[^]*${m.name}`));
    assert.match(await part(transcriber).innerText(), /50 of 98 MB/);
    assert.match(await part(speaker).innerText(), /326 MB/);
    await part(speechDetector).getByText("Ready").waitFor();
    assert.ok(await t.page.locator("[data-do=stop]").isVisible());
    await state(t.page, "^Listening");
    assert.ok(await t.page.locator(".cb-voice-parts").isHidden());
    return t;
  },
  "a second download, for a clearer voice, is explained and counted": async () => {
    const t = await open({ delay: 1500, loadedMb: { [transcriber.id]: 98, [speaker.id]: 163 }, modelTesting: true, clearer: 263 });
    await t.page.click(".cb-mic");
    await t.page.click("[data-do=start]");
    await t.page.locator(`[data-model="${speaker.id}"]`).getByText("100 of 326 MB").waitFor();
    await state(t.page, "^Downloading the voice: 361 of about 616 MB");
    assert.ok(await t.page.locator(".cb-voice progress").getAttribute("value"));
    await state(t.page, "^Listening");
    return t;
  },
  "after the download, the wait is explained instead of sitting at 100%": async () => {
    const t = await open({ delay: 1500, loadedMb: { [transcriber.id]: 98, [speaker.id]: 326 }, modelTesting: true });
    await t.page.click(".cb-mic");
    await t.page.click("[data-do=start]");
    await state(t.page, "^Testing: it silently says");
    assert.equal(await t.page.locator(".cb-voice progress").getAttribute("value"), null);
    await state(t.page, "^Listening");
    return t;
  },
  "background noise and abandoned questions leave nothing on screen": async () => {
    const noisy = await open({ heard: "We'll be right back. We'll be right back. We'll be right back." });
    await startVoice(noisy);
    await say(noisy.page, 1600);
    await noisy.page.waitForTimeout(1500);
    assert.equal(await noisy.page.locator(".cb-msg.user").count(), 0);
    assert.equal(noisy.asked.length, 0);
    await noisy.context.close();
    const t = await open();
    await startVoice(t);
    await t.page.evaluate(() => window.talk(true));
    await t.page.locator(".cb-msg.user").waitFor(); // the live transcript
    await t.page.click("[data-do=stop]");
    assert.equal(await t.page.locator(".cb-msg.user").count(), 0);
    return t;
  },
  "a denied microphone downloads nothing and leaves chat working": async () => {
    const t = await open({ mic: "denied" });
    await t.page.click(".cb-mic");
    await t.page.click("[data-do=start]");
    await t.page.getByText("Voice needs your microphone").waitFor();
    assert.ok(!t.requests.some((r) => /voice-worker/.test(r)));
    await typedChatWorks(t);
    return t;
  },
  "without WebGPU or a built-in voice, text is offered instead": async () => {
    const t = await open({ gpu: false });
    await t.page.click(".cb-mic");
    await t.page.getByText("Voice needs a browser with WebGPU").waitFor();
    await typedChatWorks(t);
    await t.context.close();
    const phone = await open({ ...PHONE });
    await phone.page.click(".cb-mic");
    await phone.page.getByText("Voice needs a built-in English voice").waitFor();
    assert.ok(await phone.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await typedChatWorks(phone);
    return phone;
  },
  "phones listen, answer with their own voice with the microphone off, then listen again": async () => {
    const t = await open({ ...PHONE, gpu: false, deviceVoiceMs: 700, delay: 600 });
    await t.page.click(".cb-mic");
    await t.page.waitForSelector("[data-do=start]");
    assert.match(await t.page.locator(".cb-voice").innerText(), /device's built-in voice[^]*about 79 MB/);
    await t.page.click("[data-do=start]");
    await t.page.locator(`[data-model="${transcriber.id}"]`).getByText("30 of 63 MB").waitFor();
    assert.ok(await t.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await state(t.page, "^Listening");
    await say(t.page);
    await state(t.page, "^Speaking");
    await state(t.page, "^Listening. Ask");
    const said = await t.page.evaluate(() => window.said);
    assert.deepEqual(said.map((x) => x.text), ["David works at AT&T.", "He builds platforms for engineers."]);
    assert.ok(said.every((x) => !x.micOpen), "the microphone was open while the phone spoke");
    await t.page.evaluate(() => window.talk(true)); // a second question, ended with a tap instead of a pause
    await t.page.waitForTimeout(700);
    await t.page.getByText("Done", { exact: true }).click();
    await state(t.page, "^Speaking");
    assert.equal(t.asked.length, 2);
    return t;
  },
  "phones can interrupt with a tap, and leaving the page turns the microphone off": async () => {
    const t = await open({ ...PHONE, gpu: false, deviceVoiceMs: 4000 });
    await startVoice(t);
    await say(t.page);
    await state(t.page, "^Speaking");
    await t.page.waitForTimeout(800);
    await t.page.click("[data-do=tap]");
    await state(t.page, "^Listening. Ask");
    const heard = await t.page.locator(".cb-msg:has(.cb-cut)").innerText();
    assert.ok(/^David/.test(heard) && !/platforms/.test(heard), heard);
    assert.equal(await t.page.evaluate(() => window.said.length), 1);
    await t.page.evaluate(() => { Object.defineProperty(document, "hidden", { value: true }); document.dispatchEvent(new Event("visibilitychange")); });
    assert.equal(await t.page.evaluate(() => window.micTracks.filter((x) => x.readyState === "live").length), 0);
    return t;
  },
  "if a phone blocks the microphone after an answer, one tap brings it back": async () => {
    const t = await open({ ...PHONE, gpu: false, deviceVoiceMs: 500 });
    await startVoice(t);
    await t.page.evaluate(() => {
      const real = navigator.mediaDevices.getUserMedia;
      navigator.mediaDevices.getUserMedia = async () => { navigator.mediaDevices.getUserMedia = real; throw new DOMException("tap needed", "NotAllowedError"); };
    });
    await say(t.page);
    await state(t.page, "^Your phone paused the microphone");
    await t.page.getByText("Keep talking").click();
    await state(t.page, "^Listening. Ask");
    await say(t.page);
    await state(t.page, "^Speaking");
    return t;
  },
  "switching app during a phone download doesn't cancel it or open the microphone": async () => {
    const t = await open({ ...PHONE, gpu: false, deviceVoiceMs: 500, delay: 600 });
    const hide = (on) => t.page.evaluate((on) => { Object.defineProperty(document, "hidden", { value: on, configurable: true }); document.dispatchEvent(new Event("visibilitychange")); }, on);
    await t.page.click(".cb-mic");
    await t.page.click("[data-do=start]");
    await state(t.page, "^Downloading");
    await hide(true);
    await t.page.waitForTimeout(1000);
    assert.equal(await t.page.evaluate(() => window.micTracks.filter((x) => x.readyState === "live").length), 0);
    await hide(false);
    await state(t.page, "^Listening. Ask");
    return t;
  },
  "a download the host refuses is tried again, then explained": async () => {
    const t = await open({ fail: 'Error (429) occurred while trying to load file: "x"', failTimes: 1 });
    await t.page.click(".cb-mic");
    await t.page.click("[data-do=start]");
    await state(t.page, "^The download was interrupted");
    await state(t.page, "^Listening");
    await t.context.close();
    const down = await open({ fail: "Failed to fetch" });
    await down.page.click(".cb-mic");
    await down.page.click("[data-do=start]");
    await down.page.getByText("download isn't available right now").waitFor();
    await typedChatWorks(down);
    return down;
  },
  "models that fail, or run too slowly, fall back to text": async () => {
    const broken = await open({ fail: "gpu lost" });
    await broken.page.click(".cb-mic");
    await broken.page.click("[data-do=start]");
    await broken.page.getByText("Voice couldn't start on this device").waitFor();
    await typedChatWorks(broken);
    await broken.context.close();
    const slow = await open({ slowness: 3, testing: false });
    await slow.page.click(".cb-mic");
    await slow.page.click("[data-do=start]");
    await slow.page.getByText("too slow for a smooth voice").waitFor();
    await typedChatWorks(slow);
    return slow;
  },
  "the free limit is explained in voice and in text": async () => {
    const message = "Ask David has used up today's free answers.";
    const t = await open({ answer: { status: 503, contentType: "application/json", body: JSON.stringify({ message }) } });
    await startVoice(t);
    await say(t.page);
    await t.page.getByText(message).waitFor();
    await state(t.page, "^Listening");
    await t.page.fill(".cb-input", "hello");
    await t.page.press(".cb-input", "Enter");
    await t.page.waitForFunction((m) => document.querySelectorAll(".cb-msg.bot").length >= 3, message);
    return t;
  },
  "voice works from the keyboard and announces its state": async () => {
    const t = await open();
    await t.page.focus(".cb-mic");
    await t.page.keyboard.press("Enter");
    await t.page.waitForFunction(() => document.activeElement?.dataset.do === "start");
    await t.page.keyboard.press("Enter");
    await state(t.page, "^Listening");
    assert.equal(await t.page.getAttribute(".cb-voice-status", "role"), "status");
    assert.equal(await t.page.evaluate(() => document.activeElement.dataset.do), "stop");
    await t.page.keyboard.press("Enter");
    assert.ok(await t.page.evaluate(() => document.activeElement.classList.contains("cb-mic")));
    return t;
  },
};

let failed = 0;
const names = Object.keys(tests);
const next = async () => {
  for (let name = names.shift(); name; name = names.shift()) {
    try {
      await (await tests[name]()).context.close();
      console.log(`pass  ${name}`);
    } catch (err) {
      failed++;
      console.log(`FAIL  ${name}\n      ${String(err.stack).split("\n").slice(0, 5).join("\n      ")}`);
    }
  }
};
await Promise.all([next(), next(), next()]);
await browser.close();
server.close();
console.log(failed ? `\n${failed} failed.` : "\nAll browser tests passed.");
process.exitCode = failed ? 1 : 0;
