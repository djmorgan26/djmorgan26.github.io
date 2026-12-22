/**
 * Conversation tests with a fake clock, microphone, models and speaker.
 * They cover pauses, interruption, cancellation, history, echo and failures.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { VoiceSession, correctNames, firstPhrase, heardPart, isEcho, soundsInvented, soundsUnfinished, toSpokenText } from "../../assets/js/voice-session.js";
import { VOICE } from "../../assets/js/ask-david-config.js";

const FRAME_MS = 32;
const settle = async () => { for (let i = 0; i < 30; i++) await null; await new Promise((r) => setImmediate(r)); };

function setup({ says = ["What does David do?"], sentences = ["David works at AT&T.", "He builds platforms."], transcribeError, speakError, askError, askHangs } = {}) {
  const t = { clock: 0, events: [], played: [], stops: 0, asked: [], signals: [], dropped: 0, volume: [], messages: [] };
  let playing = null;
  t.fraction = 0.5;
  t.session = new VoiceSession({
    now: () => t.clock,
    messages: t.messages,
    transcribe: async () => { if (transcribeError) throw new Error("gpu lost"); return says.length > 1 ? says.shift() : says[0]; },
    ask: async (messages, { signal, onFirstWords, onSentence }) => {
      t.asked.push(messages);
      t.signals.push(signal);
      if (askError) throw Object.assign(new Error("x"), { visitorMessage: askError });
      if (askHangs) return new Promise(() => {});
      onFirstWords();
      for (const s of sentences) onSentence(s);
    },
    speak: async (text) => { if (speakError) throw new Error("tts"); return { text }; },
    dropQueued: () => t.dropped++,
    player: {
      play: (sound) => { t.played.push(sound.text); let end; const ended = new Promise((r) => (end = r)); playing = end; return { started: Promise.resolve(), ended }; },
      stop: () => { t.stops++; playing = null; return t.fraction; },
      quieter: () => t.volume.push("quieter"),
      normal: () => t.volume.push("normal"),
    },
    onChange: (e) => t.events.push(e),
  });
  t.finishSound = async () => { const end = playing; playing = null; end?.(); await settle(); };
  t.hear = async (ms, probability) => {
    for (let i = 0; i < Math.round(ms / FRAME_MS); i++) {
      t.clock += FRAME_MS;
      t.session.onFrame(new Float32Array(VOICE.frameSamples), probability, t.clock);
      await settle();
    }
  };
  t.talk = (ms) => t.hear(ms, 0.95);
  t.quiet = (ms) => t.hear(ms, 0.02);
  t.last = (type) => t.events.filter((e) => e.type === type).at(-1);
  return t;
}

test("a question is answered aloud and kept in history", async () => {
  const t = setup();
  await t.talk(1000); await t.quiet(900);
  assert.equal(t.session.state, "speaking");
  await t.finishSound(); await t.finishSound();
  assert.equal(t.session.state, "listening");
  assert.deepEqual(t.messages.map((m) => m.content), ["What does David do?", "David works at AT&T. He builds platforms."]);
  const { timing } = t.last("timing");
  assert.ok(timing.endOfSpeech >= VOICE.endOfTurnMs && timing.endOfSpeech < VOICE.endOfTurnMs + 100);
  for (const stage of ["transcribed", "firstWords", "firstAudio", "total"]) assert.ok(Number.isFinite(timing[stage]), stage);
});

test("a natural pause does not end the turn", async () => {
  const t = setup();
  await t.talk(600); await t.quiet(VOICE.endOfTurnMs - 100); await t.talk(600);
  assert.equal(t.asked.length, 0);
  assert.equal(t.session.state, "hearing");
});

test("an unfinished sentence gets a longer pause", async () => {
  const t = setup({ says: ["I was wondering about the"] });
  await t.talk(600); await t.quiet(VOICE.unfinishedTurnMs - 200);
  assert.equal(t.asked.length, 0);
  await t.quiet(400);
  assert.equal(t.asked.length, 1);
});

test("a question that ends in a small word is answered without the longer pause", async () => {
  for (const complete of ["What does David work on?", "What's his newest paper about?", "Who does he work with?"]) assert.ok(!soundsUnfinished(complete), complete);
  for (const partial of ["Tell me about", "What about the", "What is his", "He works on", "What is the?", "So, about?"]) assert.ok(soundsUnfinished(partial), partial);
  const t = setup({ says: ["What does David work on?"] });
  await t.talk(1000); await t.quiet(VOICE.endOfTurnMs + 100);
  assert.equal(t.asked.length, 1);
});

test("carrying on after the pause joins both halves into one question", async () => {
  const t = setup({ says: ["What did he build?", "At AT&T I mean."], askHangs: true });
  await t.talk(600); await t.quiet(900);
  assert.equal(t.session.state, "thinking");
  await t.talk(600);
  assert.ok(t.signals[0].aborted);
  await t.quiet(900);
  assert.equal(t.asked[1].at(-1).content, "What did he build? At AT&T I mean.");
  assert.equal(t.messages.length, 1);
});

test("interrupting stops speech within 300 ms, cancels the answer and discards the rest", async () => {
  const t = setup({ sentences: ["One two three four.", "Never spoken."] });
  await t.talk(600); await t.quiet(900);
  assert.equal(t.session.state, "speaking");
  await t.talk(200);
  const cut = t.last("interrupted");
  assert.ok(cut.stoppedAfter <= VOICE.targets.interruptMs, `${cut.stoppedAfter} ms`);
  assert.deepEqual([t.stops, t.dropped, t.signals[0].aborted], [1, 1, true]);
  await settle();
  assert.deepEqual(t.played, ["One two three four."]);
  assert.equal(t.volume[0], "quieter"); // softer even before we're sure
});

test("history keeps only the words that were heard", async () => {
  const t = setup({ sentences: ["First one done.", "Alpha beta gamma delta.", "Never spoken."] });
  await t.talk(600); await t.quiet(900);
  await t.finishSound();
  await t.talk(200);
  assert.equal(t.messages.at(-1).content, "First one done. Alpha beta");
});

test("a short cough while speaking only dips the volume", async () => {
  const t = setup();
  await t.talk(600); await t.quiet(900);
  await t.talk(FRAME_MS * 3); await t.quiet(200);
  assert.equal(t.stops, 0);
  assert.deepEqual(t.volume, ["quieter", "normal"]);
});

test("quiet speaker echo is below the stricter interruption level", async () => {
  const t = setup();
  await t.talk(600); await t.quiet(900);
  await t.hear(2000, VOICE.interruptThreshold - 0.05);
  assert.equal(t.stops, 0);
});

test("hearing its own words back never becomes a question", async () => {
  const t = setup({ says: ["What does David do?", "David works at AT&T"] });
  await t.talk(600); await t.quiet(900);
  await t.talk(600); await t.quiet(900);
  assert.equal(t.asked.length, 1);
  assert.equal(t.last("ignored").echo, true);
});

test("noise that isn't words is ignored", async () => {
  for (const noise of ["", "[BLANK_AUDIO]", "...", "um"]) {
    const t = setup({ says: [noise] });
    await t.talk(400); await t.quiet(1800);
    assert.equal(t.asked.length, 0, noise);
    assert.equal(t.session.state, "listening");
  }
});

test("lines the transcriber invents for background noise are never shown or asked", async () => {
  for (const invented of ["We'll be right back. We'll be right back. We'll be right back. We'll be right back. We'll be right back.", "you you you you", "Thank you so much for watching and I will see you next time."]) {
    const t = setup({ says: [invented] });
    await t.talk(500); await t.quiet(1800);
    assert.equal(t.asked.length, 0, invented);
    assert.equal(t.last("hearing"), undefined, invented);
    assert.equal(t.session.state, "listening");
  }
  assert.ok(!soundsInvented("What did he do at AT&T, and what did he do before AT&T?", 3));
  assert.ok(!soundsInvented("Hi", 0.1));
});

test("a cough while thinking doesn't lose the question", async () => {
  const t = setup({ says: ["What did he build?", "um"], askHangs: true });
  await t.talk(600); await t.quiet(900);
  await t.talk(200); await t.quiet(1800);
  assert.equal(t.asked.length, 2);
  assert.equal(t.asked[1].at(-1).content, "What did he build?");
});

test("service, speech and transcription failures return to listening with a message", async () => {
  const limit = setup({ askError: "Today's free answers are used up." });
  await limit.talk(600); await limit.quiet(900);
  assert.equal(limit.last("error").message, "Today's free answers are used up.");
  assert.equal(limit.session.state, "listening");

  const speech = setup({ speakError: true });
  await speech.talk(600); await speech.quiet(900);
  assert.equal(speech.last("error").stage, "speech");
  assert.ok(speech.last("answer")); // the text is still on screen

  const ears = setup({ transcribeError: true });
  await ears.talk(600); await ears.quiet(900);
  assert.equal(ears.last("error").stage, "transcription");
  assert.equal(ears.session.state, "listening");
});

test("stopping cancels everything and ignores later audio", async () => {
  const t = setup();
  await t.talk(600); await t.quiet(900);
  t.session.stop();
  assert.ok(t.signals[0].aborted && t.stops === 1);
  await t.talk(1000); await t.quiet(2000);
  assert.equal(t.asked.length, 1);
  assert.equal(t.session.state, "stopped");
});

test("a very long turn is ended, and silence releases the microphone", async () => {
  const t = setup();
  await t.talk((VOICE.maxTurnSeconds + 1) * 1000);
  assert.equal(t.asked.length, 1);
  const idle = setup();
  await idle.quiet((VOICE.idleStopSeconds + 1) * 1000);
  assert.ok(idle.last("idle"));
});

test("text helpers", () => {
  assert.equal(toSpokenText("He saved **$3M+** a year.\n[[button:Read|/resume/]]"), "He saved 3 million dollars a year.");
  assert.equal(toSpokenText("A ~10-person team, 50+ skills, 10x faster"), "A about 10-person team, more than 50 skills, 10 times faster");
  assert.equal(correctNames("What is print gen? And cloud code at A T and T, and the Kaushii assistant."), "What is PrintGen? And Claude Code at AT&T, and the Kalshi assistant.");
  assert.equal(correctNames("What does David do at AT&T?"), "What does David do at AT&T?");
  assert.ok(soundsUnfinished("Tell me about the") && !soundsUnfinished("Where did he study?"));
  assert.ok(isEcho("works at AT&T", "David works at AT&T.") && !isEcho("What about Kubernetes work", "David works at AT&T."));
  assert.equal(heardPart("a b c d", 0.5), "a b");
  const long = "David is a Senior Data/AI Engineer at AT&T's Chief Data Office, where he builds AI platforms and tools for other engineers.";
  assert.equal(firstPhrase(long).length, 2);
  assert.equal(firstPhrase(long).join(" "), long);
});
