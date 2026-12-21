---
layout: default
title: How Ask David works
permalink: /ask-david/
description: "How the Ask David voice assistant is built: speech models in the browser, a free model behind strict limits, and answers checked against this site."
---

# How Ask David works

Ask David is the assistant in the corner of this site. You can type to it or talk to it, and interrupt it like a person. It is an AI with a stock voice, not a recording or copy of mine. It costs nothing to run.

## What happens when you ask something

```
 Your browser                                      Cloudflare Worker
 ------------                                      -----------------
 microphone
   -> is someone talking?   (Silero)
   -> speech to text        (Moonshine)  -- text -->  limits and screening
                                                      search this site
                                                      language model (GLM-4.7-Flash)
 speaker                                              check every sentence
   <- text to speech        (Kokoro)     <- text ---  stream it back
```

The three speech models run on your own graphics chip, so your audio never leaves your device. Only the words are sent, and this site doesn't store them. Cloudflare, or Groq as a backup, processes those words to write the answer.

## Choices, and what they cost

- **Speech in the browser.** Private and free at any traffic level. The price is a download of about 290 to 450 MB, so it starts only when you ask for it, and phones get text instead.
- **A pause is not the end.** It starts transcribing after a third of a second of silence, but waits 0.7 seconds before answering, or 1.6 seconds if you sound mid-sentence. If you carry on, both halves become one question.
- **Interrupting really cancels.** Speech stops, the unfinished answer is cancelled, and only the words you actually heard stay in the conversation. Otherwise the model would think it had told you things it hadn't.
- **Search by keyword and by meaning.** Keywords are exact about names. Embeddings understand other wordings. On {{ site.data.ask_david.search_questions }} questions worded unlike the site, keywords alone found the right section {{ site.data.ask_david.search_keyword }} times, and both together {{ site.data.ask_david.search_both }} times. The site is small enough that no vector database is needed.
- **Every sentence is checked before it is sent.** Names, numbers, links and claims such as awards must match the text the model was given. If one doesn't, the answer stops there. It sometimes says "I'm not sure" when it could have answered, which is the better mistake.
- **Hard limits, no bill.** Usage is counted on the server and stops below the free allowances. At the limit you get a message, not an invoice for me.

## Measured results

| What | Result |
|---|---|
| Question scenarios passed, spoken style | {{ site.data.ask_david.voice_passed }} of {{ site.data.ask_david.scenarios }} |
| Question scenarios passed, typed style | {{ site.data.ask_david.text_passed }} of {{ site.data.ask_david.scenarios }} |
| Question sent to first words back | median {{ site.data.ask_david.first_words_median_ms }} ms, 95th percentile {{ site.data.ask_david.first_words_p95_ms }} ms |
{% if site.data.ask_david.laptop.device %}| You stop talking to first sound | median {{ site.data.ask_david.laptop.first_sound_median_ms }} ms, 95th percentile {{ site.data.ask_david.laptop.first_sound_p95_ms }} ms, on {{ site.data.ask_david.laptop.device }} |
{% endif %}
Measured {{ site.data.ask_david.measured }}. The scenarios cover correct facts, unknown answers, false claims, prompt injection and private information. First words were measured from a cloud server, not a home connection.

{% unless site.data.ask_david.laptop.device %}The full time from the end of your question to the first sound depends on your graphics chip and has not been measured on a laptop yet. The target is a median under 1.5 seconds.{% endunless %} Once voice is on, open "Speed of each turn" to see it on your own device, stage by stage.

## Known limits

- The sentence check catches unsupported names, numbers and claims. It can't catch every way of being wrong, such as a true fact described badly.
- Voice needs WebGPU: a recent Chrome, Edge or Safari on a computer. Everyone else gets text.
- Loud speakers in an echoing room can still interrupt it. Headphones fix that.
- It understands English only, and may mishear unusual names.
- The first download comes from Hugging Face and jsDelivr, who can see your IP address like any website you visit.

The [code is public](https://github.com/djmorgan26/djmorgan26.github.io), including the tests.
