---
layout: page
title: About me
permalink: /about/
description: "The story around David Morgan's resume: how the work gets done, the side projects, the background and what comes next."
---


<img src="{{ '/assets/img/headshot.jpg' | relative_url }}" alt="David Morgan" class="headshot">

I'm a Senior Data/AI Engineer at AT&T's Chief Data Office. I build AI and non-AI platforms inside a company where security, compliance, and stakeholder management are not optional.

The thing I care about is the combination. I live at the front of the AI-tooling curve and use it to build whatever the work needs: early MCP adopter, design partner for AT&T's internal AI coding tool, part of a ~25-person design-partner cohort at Windsurf, and the go-to person for AI-fueled coding across the CDO. But I do that *while* shipping real work at enterprise scale. Most engineers I meet have one side or the other. I'm trying to be good at both, and this site is where I write about what that's taught me.

This page is the story around my [resume]({{ '/resume/' | relative_url }}): the work, the projects I build on my own time, and what I'm looking for next.

## At AT&T

I started in the Technology Development Program in 2024 and moved into my current role in the Chief Data Office in early 2026. The pattern across both has been the same: take on the thing nobody else has untangled yet, ship it end to end, then turn it into something the rest of the org can reuse.

The [resume]({{ '/resume/' | relative_url }}) lists the platforms and their results. This is some of what doesn't fit there.

### Behind the platforms

- **Leading people more senior than me.** On the multi-tenant orchestration platform I'm the technical lead for engineers and contractors who mostly have more experience than I do. The work runs from planning and governance approval through Azure build-out, networking and delivery.
- **Making migrations add up.** The network org brought me in because earlier AI-assisted attempts at moving its legacy tools were one-off, and lost their value between migrations. That's why I built a shared rulebook with feedback loops, so each migration starts from what the last one learned.
- **Keeping data trustworthy.** Alongside the Databricks upgrade I added automated data-freshness checks and cluster cost-tagging. Troubleshooting time dropped from days to hours, and silent failures stopped slipping past us.
- **Being noticed for it.** When AT&T's CTO called out the project-management platform on a company-wide broadcast, it was as the kind of execution the company wants in future leaders.

### Tooling and teaching

Some of the highest-leverage things I do aren't platforms. They change how other engineers ship.

- **Skills other people reuse.** When something works, I package it so other engineers and their agents can use it: Terraform, private networking, identity, container hardening, disaster recovery. Earlier packages cover running parallel agents in git worktrees, automated Playwright demos, and removing secrets from git history.
- **AI-Fueled Coding (AIFC) Lunch & Learn.** I delivered the CDO's session on the day-to-day workflows that make this stuff actually productive instead of cosmetically impressive. Being the go-to person for it mostly means showing up to someone's stuck workflow and pairing through it. One example was unblocking a colleague's Power BI, Copilot and Power Automate pipeline that had been stuck for weeks.
- **Q2 GenAI Hackathon (top three).** My network-analytics chatbot ran on local Ollama models. It was the first time I'd built anything around fully local inference, and most of what got me serious about the gateway and edge story I write about now.

### Cross-org and program work

- **Several business partners at once.** I was the only TDP member in Atlanta supporting more than one, running parallel product-owner, developer, DevOps and architect work. It's most of what taught me how to actually ship inside the org.
- **Microsoft Platforms Committee.** I led it solo after my co-lead departed, running training and Lunch-and-Learn events on Azure, Power Platform and Microsoft 365 for the cohort.
- **Company security Capture the Flag.** In my first one I placed 17th of ~160, mostly by leaning hard on AI tooling to compensate for inexperience. The lesson was about applying AI outside its usual lane.

## On my own time

I build a lot of small things, and the breadth is deliberate: it's how I learn what these tools can and can't actually do. The headline ones, with screenshots and live demos, are on the [projects page]({{ '/projects/' | relative_url }}). A few that aren't there:

- **Legal Modernization Toolkit + SecureCounsel.** A Claude Code plugin and Python toolkit helping small law firms adopt AI without leaking client data or waiving privilege. Built initially for a real Alpharetta estate-planning firm engagement, with a Presidio-based de-identification core and reversible pseudonymization. The most regulated context I've shipped into outside AT&T.
- **SynthSeed.** An AI companion app where users hatch and raise a unique personality from a randomized seed. It starts nonverbal, learns to speak, and develops a persistent personality over weeks of interaction. React Native + Supabase + Anthropic Claude + Mem0/Zep Graphiti for long-horizon memory.
- **Invest4Me.** An MCP-driven portfolio supervisor, and one of the projects that taught me what an agentic workflow looks like once you've shipped one rather than read about it.
- **A resell bot** I built for selling my and my family's things on eBay and Facebook Marketplace when the official APIs weren't an option. Small, practical, and a tidy demonstration of the [context-injection ideas](/2026/05/25/strategical-context-injection.html) I write about. It stays private because it touches buyer PII and my own financial scans, but it gets used.

## A bit of background

I started at AT&T as a summer intern in 2021 and stayed across three summers before joining full time. The middle internship was on a quantum-cybersecurity team supporting the government-mandated move to quantum-safe encryption, presenting to VPs and the CISO on Grover's Algorithm and cryptographic agility. That's where the quantum interest started.

I studied finance and business analytics at the University of Georgia's Terry College of Business. The finance background is why so many of my side projects end up pointed at markets.

## What I'm looking for next

A team of fast-moving builders I can both contribute to and learn from, where working at the bleeding edge of AI is the default, and where an enterprise-scale, battle-tested perspective is treated as an asset rather than baggage. I'm most interested in frontier AI labs and the teams building the tools the rest of us code with.

If that sounds like your team, I'd love to talk.

<p class="social-icons about-socials">{% include social-links.html resume=true %}</p>
