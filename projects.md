---
layout: default
title: Projects
permalink: /projects/
description: "Selected side projects: AI agents, prediction markets, quantum computing, 3D printing. Live demos, no login required."
featured:
  - name: Financial Analysis Agent System
    image: financial-analysis-agent-system.webp
    alt: "Finance dashboard showing net worth, linked accounts and an AI-suggested next step, with sample data"
    short: Puts brokerage, crypto and market data in one dashboard, with an AI agent that knows your preferences.
    why: Every user’s data is kept separate.
    screen: Finance|Agent
    icon: chart
    stack: Next.js 16 · Supabase + RLS · Claude Code + Gemini
    desc: >-
      A multi-user finance dashboard aggregating Schwab, Coinbase, and Finnhub,
      with two AI layers: a Claude Code <code>/invest</code> skill for portfolio
      analysis and an in-app Gemini agent with read/write access to user preferences.
    demo: https://financial-analysis-agent-one.vercel.app
    repo: https://github.com/djmorgan26/FinancialAnalysisAgentSystem
  - name: Kalshi Investment Assistant
    image: kalshi-investment-assistant.webp
    alt: "Trading dashboard with a portfolio chart, win rate and open positions, with simulated data"
    short: Scans prediction markets every few minutes, looks for prices that seem wrong, and tests its ideas with paper trades.
    why: Combines eight data sources.
    screen: Kalshi|Assistant
    icon: line
    stack: Next.js · Supabase · Python ML · WebSockets
    desc: >-
      An autonomous edge-finding engine running 10 strategies across 40,000+
      prediction markets every five minutes, fusing eight data sources over
      WebSocket fan-out, validated against paper trading.
    demo: https://kalshi-assistant.vercel.app
    repo: https://github.com/djmorgan26/Invest
  - name: Hybrid Quantum-Classical Starter Kit
    image: hybrid-quantum-classical-starter-kit.webp
    alt: "Bar chart of one demo run: random guess 7, simple classical 12, strong classical 13, quantum 13"
    short: Working quantum examples, each next to a strong classical version of the same problem.
    why: Honest about where quantum doesn’t win yet.
    stack: Qiskit · D-Wave Ocean · quimb
    desc: >-
      A working implementation of the variational hybrid pattern: a classical
      optimizer driving short quantum circuits, the same skeleton VQE and QAOA
      use. Every quantum kernel ships next to a competitive classical baseline
      on the same input, because a repo that shows quantum results in isolation
      teaches the wrong mental model.
    repo: https://github.com/djmorgan26/TheHybridHorizon
  - name: PrintGen
    image: printgen.webp
    alt: "Marketplace grid of 3D models, including a rabbit, a teapot and a rubber duck, with sample listings"
    short: Describe an object or upload a picture, get a 3D model, and send it to a real printer.
    why: Goes from software all the way to a physical thing.
    screen: PrintGen
    icon: cube
    stack: Next.js · TypeScript · Bambu Lab pipeline
    desc: >-
      An AI 3D-print marketplace: text- and image-to-3D generation feeding a
      local Bambu Lab printer pipeline that slices and prints over the LAN.
      The fun of it is crossing the software-to-physical-hardware boundary.
    demo: https://printgen.vercel.app/marketplace
    repo: https://github.com/djmorgan26/printgen
  - name: URFMP
    image: urfmp.webp
    alt: "Robot fleet dashboard with status, temperature and power readings, from a simulated fleet"
    short: One dashboard for industrial robots from different makers.
    why: The live demo runs a simulated fleet.
    screen: URFMP
    icon: arm
    stack: TypeScript monorepo · PostgreSQL · Docker
    desc: >-
      A fleet-management platform for industrial robots from heterogeneous
      vendors (UR, ABB, FANUC). The live dashboard runs a simulated fleet,
      no login.
    demo: https://urfmp.vercel.app
    repo: https://github.com/djmorgan26/urfmp
  - name: This site, including Ask David
    image: ask-david.webp
    alt: "The Ask David chat window open on this site"
    short: Type or talk to Ask David, and it answers from my resume and writing.
    why: Each sentence is checked against the source before it is sent.
    stack: WebGPU speech models · Cloudflare Workers AI · Jekyll
    desc: >-
      The blog you are reading, plus the Ask David assistant in the corner. Type
      or talk to it: speech recognition and speech run in your browser, and a
      Cloudflare Worker answers from my resume and writing, checks each sentence
      against them, and stops at the free limits.
    how: /ask-david/
    repo: https://github.com/djmorgan26/djmorgan26.github.io
more:
  - name: fantasy-football-assistant
    desc: a fantasy football app with a live view of games across all your leagues
    url: https://github.com/djmorgan26/fantasy-football-assistant
  - name: MCPBuilder
    desc: a visual builder for custom MCP servers
    url: https://github.com/djmorgan26/MCPBuilder
  - name: agentic-workflows
    desc: reusable patterns for AI-assisted development workflows
    url: https://github.com/djmorgan26/agentic-workflows
  - name: chrome-skill
    desc: a Playwright-based browser-automation skill for Claude Code
    url: https://github.com/djmorgan26/chrome-skill
---
<article class="page projects">
  <header class="post-header">
    <h1 class="post-headline">Projects</h1>
  </header>
  <p class="projects-intro">I build a lot of small things to keep my intuitions sharp. These are the headline ones. Every demo runs in a no-login demo mode with mock data, so click through freely; the code behind each is public on GitHub.</p>

  <div class="project-list">
    {%- for p in page.featured %}
    <section class="project-item" id="{{ p.name | slugify }}">
      <span class="project-stack">{{ p.stack }}</span>
      <h2 class="project-title">{% if p.demo %}<a href="{{ p.demo }}" target="_blank" rel="noopener">{{ p.name }}</a>{% else %}<a href="{{ p.repo }}" target="_blank" rel="noopener">{{ p.name }}</a>{% endif %}</h2>
      <p class="project-desc">{{ p.desc }}</p>
      {% if p.image %}<img class="project-shot" src="{{ '/assets/img/projects/' | append: p.image | relative_url }}" alt="{{ p.alt }}" width="1440" height="900" loading="lazy">{% endif %}
      <p class="project-links">
        {%- if p.demo %}<a href="{{ p.demo }}" target="_blank" rel="noopener">Live demo&nbsp;&#8599;</a>{% endif %}
        {%- if p.how %}<a href="{{ p.how | relative_url }}">How it works</a>{% endif %}
        <a href="{{ p.repo }}" target="_blank" rel="noopener">Code&nbsp;&#8599;</a>
      </p>
    </section>
    {%- endfor %}
  </div>

  <div class="projects-more">
    <h2 class="projects-more-title">Smaller experiments</h2>
    <ul>
      {%- for m in page.more %}
      <li><a href="{{ m.url }}" target="_blank" rel="noopener">{{ m.name }}</a>: {{ m.desc }}.</li>
      {%- endfor %}
    </ul>
    <p class="projects-more-note">There are 20-some of these in total. The rest live on <a href="https://github.com/{{ site.github_username }}" target="_blank" rel="noopener">GitHub</a>.</p>
  </div>
</article>
