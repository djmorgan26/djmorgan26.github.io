# Ask David: the Worker

Answers questions for the chat and voice assistant on [djmorgan26.github.io](https://djmorgan26.github.io).
It costs nothing, keeps nothing a visitor says, and can only answer from approved site content.

Each question goes through the same steps, all in `src/index.js`:

1. **Checks.** Allowed origins only, and limits on size and length. An origin can be faked outside a browser, so this is not authentication; the usage limits are what protect the free plans.
2. **Limits** (`src/usage-limiter.js`). One Durable Object counts answers per day and per visitor. Visitor addresses are stored only as a hash whose salt changes daily.
3. **Fixed replies** (`src/safety.js`) for private questions and attempts to change the rules. No model is called.
4. **Search** over the approved content (`src/context.js`): BM25 keywords blended with embeddings. If embedding is slow or down, keywords alone.
5. **A free model.** Cloudflare Workers AI first. If it is out of allowance or down, Groq.
6. **A check on every sentence** (`src/safety.js`) before it is streamed. Unsupported names, numbers, links or claims stop the answer.

Models, limits and web addresses are in `../assets/js/ask-david-config.js`.

## What it knows

`npm run build:context` reads the pages and posts listed in `APPROVED_CONTENT` and writes `src/context.js`,
plus [`approved-content.md`](approved-content.md), a readable copy for review. To teach it something, publish it on the site and deploy again.
Give each post a one-line `description:`.

To block names that must never appear, list them in `.private-names.txt`, one per line. That file is never committed. The build stops if one turns up.

## Staying free

- **Cloudflare Workers Free** gives 10,000 neurons a day. Past that, requests fail; they don't bill. This holds only on the Free plan: **on Workers Paid the same usage would be charged.**
- **Groq's free plan** has no card attached, so it can only refuse.
- `LIMITS` stops below both. Visitors then see when it will be back.

## Set up and deploy

```bash
cd worker
npm install
npx wrangler login
npx wrangler secret put GROQ_API_KEY   # optional backup, free key from console.groq.com
npm run deploy:preview                 # a separate test copy, ask-david-preview
npm run deploy                         # the live one; runs the tests first
```

Deploy the Worker before publishing site changes that need it. To undo a deploy: `npx wrangler rollback`.
For voice, also see "Turn it off" in the [main README](../README.md).

`assets/js/voice-models.js` is generated. Run `npm run build:voice` after changing a speech library version.
GitHub's secret scanner may stop a push of that file, mistaking the class name `Mistral3ForConditionalGeneration` for a key.

## Test

| Command | What it checks | Uses the free allowance |
|---|---|---|
| `npm test` | Limits, backup, failures, safety checks, interruption, cancellation, pauses | No |
| `npm run test:browser` | The real page: voice on and off, denied microphone, fallbacks, keyboard | No |
| `npm run eval:search` | Search finds the right section when wording differs | No |
| `npm run eval` | Every question in `test/scenarios.json` against a real model. Add `-- --mode voice` for spoken style | Yes |

`npm run eval` uses the preview Worker and pauses when it reaches the visitor limit, so allow about 20 minutes.
A pass means these checks passed, not that a wrong answer is impossible. Read the saved answers in `test/eval-results.json` too.

### By hand, with a real microphone

Run `scripts/dev.sh` and open http://localhost:4001 on a laptop with Chrome or Edge:

- [ ] Quiet room, headphones: ask three questions. The transcript is right.
- [ ] Laptop speakers at normal volume: it doesn't interrupt or answer itself.
- [ ] Interrupt it mid-sentence: it stops at once and answers the new question.
- [ ] Pause for a second mid-question ("tell me about... his quantum work"): it waits.
- [ ] Music or a fan in the background: it doesn't start on its own, and still hears you.
- [ ] Cough or tap the desk while it talks: it carries on.
- [ ] Select Stop voice: the browser's microphone light goes off.
- [ ] Open "Speed of each turn", run the speed test, and copy the results.

On an iPhone (Safari) and an Android phone (Chrome), on the live site, because phones only allow the microphone over HTTPS:

- [ ] Ask three questions in a row. Each answer is loud enough and comes from the loudspeaker.
- [ ] It doesn't ask for the microphone again after every answer.
- [ ] Tap Interrupt while it talks: it stops and listens.
- [ ] Tap Done right after a question: it answers without waiting for the pause.
- [ ] Switch to another app during the first download, then come back: it finishes.
- [ ] Switch to another app: the microphone indicator goes off.
