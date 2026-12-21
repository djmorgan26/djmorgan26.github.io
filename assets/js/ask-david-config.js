/* ============================================================
   Ask David: every model name, limit and URL, in one place.
   Imported by the Worker (worker/src/) and by the browser voice code.
   This file is public. Never put a secret here.
   ============================================================ */

export const SITE = {
  origin: "https://djmorgan26.github.io",
  contactEmail: "davidjmorgan26@gmail.com",
  github: "https://github.com/djmorgan26",
  linkedin: "https://linkedin.com/in/davidjmorgan26",
};

/* What the assistant may know. worker/scripts/build-context.mjs reads this list,
   and nothing outside it reaches the model. */
export const APPROVED_CONTENT = {
  pages: [
    { file: "index.md", url: "/", label: "About page" },
    { file: "resume.md", url: "/resume/", label: "Resume" },
    { file: "projects.md", url: "/projects/", label: "Projects page" },
  ],
  posts: "_posts",
  // On the public site, but off limits for the assistant.
  excludedHeadings: ["What I'm looking for next"],
  excludedPhrases: [", and what I'm looking for next"],
};

export const CHAT = {
  // Cloudflare Workers AI. Free plan: requests fail (never bill) past the daily allowance.
  model: "@cf/zai-org/glm-4.7-flash",
  // Groq free plan, a separate allowance. Used only when Cloudflare is unavailable.
  backupModel: "openai/gpt-oss-20b",
  backupUrl: "https://api.groq.com/openai/v1/chat/completions",
  temperature: 0.2,
  retrySlowAfterMs: 1200, // no words yet? ask once more and use the faster reply
  maxAnswerTokens: { text: 350, voice: 130 },
  excerptCharacters: 5000,
  backupExcerptCharacters: 3000,
};

export const LIMITS = {
  answersPerDay: 250, // all visitors together; about 5,500 of Cloudflare's 10,000 free daily units
  backupAnswersPerDay: 90, // Groq's free plan allows 100 requests a day
  messagesPerVisitor: 30,
  visitorWindowSeconds: 600,
  requestBytes: 32768,
  messagesPerRequest: 16,
  charactersPerMessage: 1000,
  modelTimeoutMs: 15000,
};

export const VOICE = {
  // Pinned to exact commits, so a changed upload can never reach a visitor.
  models: {
    speechDetector: { id: "onnx-community/silero-vad", revision: "e71cae966052b992a7eca6b17738916ce0eca4ec" },
    transcriber: { id: "onnx-community/whisper-base.en", revision: "51eefc0af78b103839eda9e7e4f4186acc6517fe" },
    speaker: { id: "onnx-community/Kokoro-82M-v1.0-ONNX", revision: "1939ad2a8e416c0acfeecc08a694d14ef25f2231" },
  },
  stockVoice: "af_heart", // a stock Kokoro voice, not David's
  sampleRate: 16000,
  frameSamples: 512, // 32 ms, the size Silero expects

  // Turn taking
  speechThreshold: 0.5,
  interruptThreshold: 0.7, // stricter while the assistant is talking
  framesToStart: 3, // ~96 ms of speech opens a turn
  framesToInterrupt: 5, // ~160 ms of speech stops the assistant
  earlyTranscribeMs: 320, // start transcribing during the pause
  endOfTurnMs: 700, // a finished-sounding sentence ends after this much silence
  unfinishedTurnMs: 1600, // "I was wondering about, um..." gets longer
  liveTranscriptEveryMs: 1200,
  maxTurnSeconds: 28,
  idleStopSeconds: 120, // release the microphone if nobody talks
  firstPhraseCharacters: 60, // speak the first clause early in a long sentence
  targets: { medianMs: 1500, p95Ms: 3000, interruptMs: 300 },
};
