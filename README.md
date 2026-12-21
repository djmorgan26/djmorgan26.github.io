# djmorgan26.github.io

Personal site for David Morgan. Live at [djmorgan26.github.io](https://djmorgan26.github.io).

Built with Jekyll. Posts live in `_posts/`, drafts in `_drafts/`.

## Local preview

```bash
bundle install
bundle exec jekyll serve
# Site at http://localhost:4000
```

## Publishing a post

Move from `_drafts/` to `_posts/` with the filename format `YYYY-MM-DD-slug.md`:

```bash
mv _drafts/some-post.md _posts/2026-05-25-some-post.md
git add . && git commit -m "Publish: some post" && git push
```

Pages rebuilds automatically within ~1 minute.

## Ask David

The chat and voice assistant in the corner. How it works, with results: [`ask-david.md`](ask-david.md).

| Part | Where |
|---|---|
| Models, limits, web addresses | `assets/js/ask-david-config.js` |
| Chat window | `assets/js/chatbot.js`, `assets/css/chatbot.css` |
| Voice controls, microphone, speaker | `assets/js/voice.js` |
| Conversation rules: pauses, interruptions, history | `assets/js/voice-session.js` |
| Speech models | `assets/js/voice-worker.js`, `assets/js/voice-models.js` (generated) |
| Answers, limits, safety checks | [`worker/`](worker/README.md) |

### Turn it off

- **Voice only:** set `voice_enabled: false` in `_config.yml` and push. Typed chat stays.
- **Everything:** set `chatbot_endpoint: ""` in `_config.yml` and push. The chat button disappears.
- **Stop answers now, without waiting for the site:** `cd worker`, then `npx wrangler delete`. `npm run deploy` brings it back.

### Try changes

`scripts/dev.sh` runs the site at http://localhost:4001 against the preview Worker.
The live Worker refuses requests from localhost on purpose. Use `scripts/dev.sh restart` after switching branches.

Try voice here, not on the preview Worker's own page: Hugging Face, which hosts the speech models,
refuses requests from `workers.dev` addresses. It accepts localhost and `djmorgan26.github.io`.
