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
    { file: "about.md", url: "/about/", label: "About page" },
    { file: "resume.md", url: "/resume/", label: "Resume" },
    { file: "projects.md", url: "/projects/", label: "Projects page" },
  ],
  posts: "_posts",
  // On the public site, but off limits for the assistant.
  excludedHeadings: ["What I'm looking for next"],
  excludedPhrases: [", and what I'm looking for next"],
  // Other true ways to say what the site says. Each is accepted wherever its original appears.
  otherWordings: [
    ["M.S.", "MS Master of Science master's degree graduated GPA"],
    ["B.B.A.", "BBA Bachelor of Business Administration bachelor's degree graduated GPA"],
    ["University of Georgia", "UGA"],
  ],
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
  // Finds passages by meaning as well as by keyword. Passages are embedded when the
  // Worker is built, and each question when it is asked, so both must use the same model.
  search: {
    model: "@cf/baai/bge-small-en-v1.5",
    buildModel: "Xenova/bge-small-en-v1.5",
    questionPrefix: "Represent this sentence for searching relevant passages: ",
    timeoutMs: 500, // slower than this? use keywords alone
  },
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
  // `files` picks the variant. Sizes are what the visitor downloads once, in MB.
  // `job` and `does` are shown while it downloads.
  models: {
    speechDetector: { id: "onnx-community/silero-vad", revision: "e71cae966052b992a7eca6b17738916ce0eca4ec", files: "fp32", megabytes: 2,
      name: "Silero", job: "Hearing you", does: "Notices when you start and stop talking." },
    transcriber: { id: "onnx-community/moonshine-base-ONNX", revision: "b1e9b6aae3c3c7298f10c3798393fdf38e8fbbad", files: "q4", megabytes: 98,
      name: "Moonshine", job: "Understanding you", does: "Turns your speech into text, on your device." },
    speaker: { id: "onnx-community/Kokoro-82M-v1.0-ONNX", revision: "1939ad2a8e416c0acfeecc08a694d14ef25f2231", files: "fp32", megabytes: 326,
      name: "Kokoro", job: "Talking back", does: "Reads each answer aloud in a stock voice." },
    // Half the size. Used where the graphics chip supports it and the sound check passes.
    compactSpeaker: { files: "fp16", megabytes: 163 },
    // Phones, and computers without WebGPU: a compressed transcriber that runs on
    // the processor. Answers are read by the device's own built-in voice.
    lightTranscriber: { files: "int8", megabytes: 63 },
  },
  runtimeMegabytes: 27,
  lightRuntimeMegabytes: 14, // phones use the plain engine, without graphics support
  downloadRetrySeconds: [2, 6, 15], // the model host sometimes answers "too many requests"
  microphoneTimeoutMs: 2500, // no sound at all by then: ask for a tap
  soundCheck: "Hello, I can tell you about David and his work.", // spoken silently, then transcribed, before first use
  // Names the transcriber mishears, corrected before the question is sent.
  nameCorrections: [
    ["Kalshi", "k[aoe][lu]?s?c?h+[iy]+i?|calche|coward?shi|kaushi+|kaoshi"],
    ["PrintGen", "print,? ?(gen|jen|jenn|jam|gin)"],
    ["Claude Code", "(cloud|clawed|clod) code"],
    ["URFMP", "u\\.? ?r\\.? ?f\\.? ?m\\.? ?p\\.?|earth ?mp"],
    ["AT&T", "a ?t ?(and|&|n) ?t"],
  ],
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
  maxWordsPerSecond: 10, // nobody talks this fast, so the transcriber invented it
  idleStopSeconds: 120, // release the microphone if nobody talks
  firstPhraseCharacters: 60, // speak the first clause early in a long sentence
  maxSlowness: 0.7, // seconds of work per second of speech; slower devices get text chat
  answerTimeoutMs: 20000,
  speedTestQuestions: [
    "What does David work on?", "Where did David go to school?", "What is PrintGen?", "How many agent skills has he packaged?",
    "What is his newest paper about?", "Does he have any certifications?", "What did he do as an intern?",
    "Tell me about the geofence platform.", "What is the quantum starter kit?", "How big was his platform team?",
  ],
  targets: { medianMs: 1500, p95Ms: 3000, interruptMs: 300 },
};
