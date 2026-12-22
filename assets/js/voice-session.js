/* ============================================================
   Ask David voice: the conversation itself.
   Decides when a visitor has finished, handles interruptions, and keeps only
   what was really spoken. It touches no browser API: the microphone, models,
   network and speaker are passed in, so tests can run it with fakes.

   One turn:  listening -> hearing -> thinking -> speaking -> listening
   ============================================================ */
import { VOICE } from "./ask-david-config.js";

const plainWords = (text) => String(text).toLowerCase().replace(/[^a-z0-9' ]+/g, " ").split(/\s+/).filter(Boolean);

/** Share of `expected` words that also appear in `heard`, from 0 to 1. */
export function sameWords(heard, expected) {
  const have = new Set(plainWords(heard));
  const want = plainWords(expected);
  return want.length ? want.filter((w) => have.has(w)).length / want.length : 0;
}

const corrections = VOICE.nameCorrections.map(([name, heardAs]) => [name, new RegExp(`(?<![a-z])(${heardAs})(?![a-z])`, "gi")]);
export function correctNames(text) {
  return corrections.reduce((t, [name, heardAs]) => t.replace(heardAs, () => name), text);
}

/** Did the visitor stop mid-thought ("tell me about, um")? Then wait longer. */
export function soundsUnfinished(text) {
  // "What does he work on?" is complete, even though "He works on" is not.
  if (/\s\S+\s+(to|of|for|with|about|in|on|at|like)\?$/i.test(text.trim())) return false;
  return /(,|\.\.\.|…|-)$|\b(and|or|but|so|because|the|a|an|to|of|for|with|about|in|on|at|is|are|was|his|like|um+|uh+|er+|well|if|that|what|how|who|when|where)[.?!]?$/i.test(text.trim());
}

/** Speech models invent words like "Thank you." for coughs and hum. */
function isNoise(text) {
  return !/[a-z0-9]/i.test(text) || /^[[(].*[\])]$/.test(text.trim()) || /^(um+|uh+|hm+|mm+|oh|ah)[.,!?]*$/i.test(text.trim());
}

/** Given music or background noise, they also loop one line, or write far more words than were said. */
export function soundsInvented(text, speechSeconds) {
  const words = plainWords(text);
  if (words.length > Math.max(1, speechSeconds * VOICE.maxWordsPerSecond)) return true;
  for (let length = 1; length * 3 <= words.length; length++) if (words.every((w, i) => w === words[i % length])) return true;
  return false;
}

/** The assistant's own voice, picked up from the speakers. */
export function isEcho(heard, spoken) {
  const words = plainWords(heard);
  return words.length >= 3 && sameWords(spoken, heard) >= 0.8;
}

/** Turns a written answer into something that sounds right aloud. */
export function toSpokenText(text) {
  return text
    .replace(/\[\[[^\]]*(\]\]|$)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_`#]/g, "")
    .replace(/^\s*[-•]\s+/gm, "")
    .replace(/\$(\d+(?:\.\d+)?)M\+?/g, "$1 million dollars")
    .replace(/~\s?(\d)/g, "about $1")
    .replace(/(\d[\d,]*)\+/g, "more than $1")
    .replace(/(\d)x\b/g, "$1 times")
    .replace(/\s*\/\s*(?=[A-Z])/g, " and ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Speaks the first clause of a long sentence early, so the visitor waits less. */
export function firstPhrase(text) {
  if (text.length <= VOICE.firstPhraseCharacters * 1.5) return [text];
  const cut = text.slice(20).search(/[,;:]\s/);
  if (cut === -1 || cut + 20 > VOICE.firstPhraseCharacters * 1.5) return [text];
  return [text.slice(0, cut + 21), text.slice(cut + 22)];
}

/** The words of `text` heard before it was cut off. */
export function heardPart(text, fraction) {
  const words = text.split(" ");
  return words.slice(0, Math.floor(words.length * Math.max(0, Math.min(1, fraction)))).join(" ");
}

function join(frames) {
  const out = new Float32Array(frames.reduce((n, f) => n + f.length, 0));
  let at = 0;
  for (const f of frames) {
    out.set(f, at);
    at += f.length;
  }
  return out;
}

export class VoiceSession {
  /**
   * @param {object} parts
   *   transcribe(audio) -> Promise<string>
   *   ask(messages, { signal, onFirstWords, onSentence }) -> Promise, resolves when the answer ends
   *   speak(text) -> Promise<sound|null>
   *   player.play(sound) -> { started: Promise, ended: Promise }
   *   player.quieter() / player.normal() / player.stop() -> fraction of the current sound that played
   *   liveTranscript: false on slow devices, to transcribe only at pauses
   *   splitFirstSentence: false when speech starts at once anyway
   *   messages: the shared conversation [{ role, content }]
   *   onChange(event): tells the page what to show
   */
  constructor(parts) {
    Object.assign(this, parts);
    this.now = parts.now || (() => performance.now());
    this.state = "listening";
    this.recent = []; // audio from just before speech, so first syllables aren't lost
    this.speechRun = 0;
    this.heard = null; // the visitor's turn in progress
    this.answer = null; // the assistant's turn in progress
    this.unanswered = ""; // words said before the visitor paused and carried on
    this.lastSpoken = "";
    this.lastActivity = this.now();
  }

  setState(state) {
    if (this.state === state) return;
    this.state = state;
    this.onChange({ type: "state", state });
  }

  /** Called every 32 ms with a slice of audio and how likely it is to be speech. */
  onFrame(frame, probability, time = this.now()) {
    if (this.state === "stopped") return;
    const talking = this.answer?.playing;
    const isSpeech = probability >= (talking ? VOICE.interruptThreshold : VOICE.speechThreshold);
    if (this.heard) return this.continueTurn(frame, isSpeech || probability >= VOICE.speechThreshold - 0.15, time);

    this.recent.push(frame);
    if (this.recent.length > 12) this.recent.shift();
    if (!isSpeech) {
      if (this.speechRun >= 2) this.player.normal();
      this.speechRun = 0;
      if (this.state === "listening" && time - this.lastActivity > VOICE.idleStopSeconds * 1000) this.onChange({ type: "idle" });
      return;
    }
    if (this.speechRun++ === 0) this.speechBegan = time;
    if (talking && this.speechRun === 2) this.player.quieter();
    if (this.speechRun >= (talking ? VOICE.framesToInterrupt : VOICE.framesToStart)) this.startTurn(time);
  }

  startTurn(time) {
    if (this.answer) this.interrupt(this.speechBegan);
    this.heard = { frames: this.recent, lastSpeech: time, began: this.speechBegan, early: null, liveAt: time, liveBusy: false, speechFrames: this.speechRun };
    this.recent = [];
    this.speechRun = 0;
    this.setState("hearing");
  }

  continueTurn(frame, isSpeech, time) {
    const turn = this.heard;
    const tooLong = turn.endNow || time - turn.began > VOICE.maxTurnSeconds * 1000;
    if (!tooLong) turn.frames.push(frame);
    if (isSpeech && !tooLong) {
      turn.lastSpeech = time;
      turn.speechFrames++;
      turn.early = null; // still going, so an early transcript is out of date
      if (this.liveTranscript !== false && !turn.liveBusy && time - turn.liveAt > VOICE.liveTranscriptEveryMs) this.showLive(turn, time);
    }
    const silence = time - turn.lastSpeech;
    if (!turn.early && (silence >= VOICE.earlyTranscribeMs || tooLong)) turn.early = this.transcribeEarly(turn);
    const early = turn.early;
    if (!early?.done) return;
    if (tooLong || silence >= (soundsUnfinished(early.text) ? VOICE.unfinishedTurnMs : VOICE.endOfTurnMs)) this.finishTurn(turn, early, time);
  }

  /** The visitor tapped Done instead of waiting for the pause. */
  finishNow() {
    if (this.heard) this.heard.endNow = true;
  }

  transcribeEarly(turn) {
    const early = { done: false, text: "", startedAt: this.now() };
    this.transcribe(join(turn.frames)).then(
      (text) => {
        Object.assign(early, { done: true, text, finishedAt: this.now() });
        if (this.heard === turn && turn.early === early && !this.notWords(turn, text)) this.onChange({ type: "hearing", text: this.withEarlier(text) });
      },
      (err) => this.fail("transcription", err)
    );
    return early;
  }

  showLive(turn, time) {
    turn.liveAt = time;
    turn.liveBusy = true;
    this.transcribe(join(turn.frames)).then(
      (text) => {
        turn.liveBusy = false;
        if (this.heard === turn && !this.notWords(turn, text)) this.onChange({ type: "hearing", text: this.withEarlier(text) });
      },
      () => (turn.liveBusy = false) // the final transcript reports real failures
    );
  }

  notWords(turn, text) {
    return isNoise(text) || soundsInvented(text, (turn.speechFrames * VOICE.frameSamples) / VOICE.sampleRate);
  }

  withEarlier(text) {
    return `${this.unanswered} ${text}`.trim();
  }

  finishTurn(turn, early, time) {
    this.heard = null;
    this.lastActivity = time;
    this.resetDetector?.();
    const echo = isEcho(early.text, this.lastSpoken);
    if (this.notWords(turn, early.text) || echo) {
      this.setState("listening");
      this.onChange({ type: "ignored", echo });
      // A cough shouldn't lose a question that was still waiting for its answer.
      if (this.unanswered) this.respond(this.unanswered, null);
      return;
    }
    this.respond(this.withEarlier(early.text), {
      finishedSpeaking: turn.lastSpeech,
      endOfSpeech: time - turn.lastSpeech,
      // Transcription overlaps the pause, so this can be earlier than endOfSpeech.
      transcribed: early.finishedAt - turn.lastSpeech,
      transcriptionTook: early.finishedAt - early.startedAt,
    });
  }

  async respond(question, timing) {
    this.unanswered = "";
    const answer = { question, abort: new AbortController(), spoken: [], current: null, playing: false, queue: Promise.resolve(), first: true, timing };
    this.answer = answer;
    const live = () => this.answer === answer;
    const since = () => (timing ? this.now() - timing.finishedSpeaking : 0);
    this.messages.push({ role: "user", content: question, voice: true });
    this.setState("thinking");
    this.onChange({ type: "question", text: question });
    try {
      await this.ask(this.messages.map(({ role, content }) => ({ role, content })), {
        signal: answer.abort.signal,
        onFirstWords: () => live() && timing && (timing.firstWords = since()),
        onSentence: (text) => {
          if (!live()) return;
          this.onChange({ type: "answer", text });
          let phrases = [toSpokenText(text)].filter(Boolean);
          if (this.splitFirstSentence !== false && answer.first && phrases.length) {
            phrases = firstPhrase(phrases[0]);
            answer.first = false;
          }
          for (const phrase of phrases) this.enqueue(answer, phrase, since);
        },
      });
      await answer.queue;
      if (!live()) return;
      if (timing) timing.total = since();
      this.endAnswer(answer);
      this.setState("listening");
      if (timing?.firstAudio !== undefined) this.onChange({ type: "timing", timing });
    } catch (err) {
      if (!live()) return;
      this.player.stop();
      answer.abort.abort();
      this.endAnswer(answer);
      this.setState("listening");
      this.onChange({ type: "error", stage: err.stage || "answer", message: err.visitorMessage });
    }
  }

  /** Makes sounds one after another, and plays them in order, while more text arrives. */
  enqueue(answer, phrase, since) {
    const sound = (answer.lastSound || Promise.resolve()).then(() => (this.answer === answer ? this.speak(phrase) : null));
    answer.lastSound = sound.catch(() => null);
    sound.catch(() => {});
    answer.queue = answer.queue.then(async () => {
      let ready;
      try {
        ready = await sound;
      } catch (err) {
        throw Object.assign(new Error("speech_failed"), { stage: "speech", cause: err });
      }
      if (this.answer !== answer || !ready) return;
      const playback = this.player.play(ready);
      await playback.started;
      if (this.answer !== answer) return;
      if (!answer.playing) {
        answer.playing = true;
        if (answer.timing) answer.timing.firstAudio = since();
        this.setState("speaking");
      }
      answer.current = phrase;
      this.lastSpoken = `${this.lastSpoken} ${phrase}`.slice(-600);
      await playback.ended;
      if (this.answer !== answer) return;
      answer.spoken.push(phrase);
      answer.current = null;
    });
    answer.queue.catch(() => {});
  }

  /** Records only what was heard, then forgets the rest. */
  endAnswer(answer, fraction = 0) {
    const cutOff = answer.current ? heardPart(answer.current, fraction) : "";
    const spoken = [...answer.spoken, cutOff].filter(Boolean).join(" ");
    if (spoken) this.messages.push({ role: "assistant", content: spoken, voice: true });
    this.lastActivity = this.now();
    this.answer = null;
    return spoken;
  }

  /** Stops talking at once, cancels the answer and discards queued audio. */
  interrupt(began = this.now()) {
    const answer = this.answer;
    if (!answer) return;
    const fraction = this.player.stop();
    const stoppedAfter = this.now() - began;
    answer.abort.abort();
    this.dropQueued?.();
    const spoken = this.endAnswer(answer, fraction);
    if (!spoken) {
      // Nothing was heard yet: the visitor only paused, so join both halves.
      this.messages.splice(this.messages.findLastIndex((m) => m.role === "user"), 1);
      this.unanswered = answer.question;
    }
    this.onChange({ type: "interrupted", spoken, stoppedAfter: answer.playing ? stoppedAfter : null });
    if (answer.timing?.firstAudio !== undefined) this.onChange({ type: "timing", timing: answer.timing }); // no total: it was cut short
  }

  fail(stage, err) {
    if (this.state === "stopped") return;
    this.heard = null;
    this.setState("listening");
    this.onChange({ type: "error", stage, message: null, cause: err });
  }

  /** The visitor typed, or cleared the chat, while voice was on. */
  hush() {
    this.interrupt();
    this.unanswered = "";
    this.heard = null;
    if (this.state !== "stopped") this.setState("listening");
  }

  stop() {
    this.hush();
    this.setState("stopped");
  }
}
