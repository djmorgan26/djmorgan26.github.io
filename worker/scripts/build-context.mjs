#!/usr/bin/env node
/**
 * Build the Worker's knowledge from the approved site content, so "Ask David"
 * matches what is published and nothing is hand-maintained. The approved list
 * is APPROVED_CONTENT in assets/js/ask-david-config.js.
 *
 * Emits:
 *  - worker/src/context.js, what the Worker reads:
 *      FACTS          the resume, sent with every question
 *      PROJECTS       every project and its one-line description
 *      WRITING_INDEX  every post, newest first, with date, url and summary
 *      SITE_CHUNKS    all approved text in heading-sized sections, for retrieval
 *  - worker/approved-content.md, the same text for a person to review.
 *
 * If worker/.private-names.txt exists (one name per line, never committed), the
 * build fails when any of those names appears in the content.
 *
 * Run before `wrangler deploy` (npm's predeploy script wires this up).
 */
import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { APPROVED_CONTENT, SITE, CHAT } from "../../assets/js/ask-david-config.js";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..", "..");
const out = resolve(here, "..", "src", "context.js");

const MAX_CHUNK_CHARS = 1400;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function splitFrontmatter(text) {
  const meta = {};
  if (!text.startsWith("---")) return { meta, body: text };
  const end = text.indexOf("\n---", 3);
  if (end === -1) return { meta, body: text };
  for (const line of text.slice(3, end).split("\n")) {
    const m = line.match(/^([A-Za-z_]+):\s*(.*)$/);
    if (m) meta[m[1]] = m[2].trim().replace(/^"(.*)"$/, "$1").replace(/\\"/g, '"');
  }
  return { meta, body: text.slice(end + 4).replace(/^\s+/, "") };
}

function clean(text) {
  for (const phrase of APPROVED_CONTENT.excludedPhrases) text = text.split(phrase).join("");
  return text
    .replace(/\{%[^%]*%\}/g, "")
    .replace(/\{\{[^}]*\}\}/g, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<img[^>]*>/gi, "")
    .replace(/<figcaption>([\s\S]*?)<\/figcaption>/gi, "Figure: $1")
    .replace(/<\/?[a-z][^>]*>/gi, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\r/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function firstParagraph(body) {
  for (const p of clean(body).split(/\n\n/)) {
    const t = p.replace(/[*_`#>]/g, "").trim();
    if (t.length > 60 && !/^\[.*\]\(.*\)$/.test(t)) return t.length > 220 ? t.slice(0, 217) + "..." : t;
  }
  return "";
}

// Keep each index line short: whole sentences up to ~240 chars.
function shorten(text) {
  const t = text.replace(/\s*[—–]\s*/g, ", ").trim();
  if (t.length <= 240) return t;
  let out = "";
  for (const sent of t.split(/(?<=[.!?])\s+/)) {
    if ((out + " " + sent).trim().length > 240) break;
    out = (out + " " + sent).trim();
  }
  return out || t.slice(0, 237) + "...";
}

function chunk(sourceLabel, url, text) {
  const chunks = [];
  let heading = "";
  let buf = [];
  const flush = () => {
    const body = buf.join("\n\n").trim();
    buf = [];
    if (!body) return;
    // Split oversize sections on paragraph boundaries.
    let cur = "";
    const paras = [];
    for (const para of body.split(/\n\n/)) {
      if (para.length <= MAX_CHUNK_CHARS) { paras.push(para); continue; }
      // A single huge paragraph: split it on sentence boundaries.
      let piece = "";
      for (const sent of para.split(/(?<=[.!?])\s+/)) {
        if (piece && piece.length + sent.length > MAX_CHUNK_CHARS) { paras.push(piece); piece = ""; }
        piece = piece ? piece + " " + sent : sent;
      }
      if (piece) paras.push(piece);
    }
    for (const para of paras) {
      if (cur && cur.length + para.length > MAX_CHUNK_CHARS) {
        chunks.push({ source: sourceLabel, url, heading, text: cur });
        cur = "";
      }
      cur = cur ? cur + "\n\n" + para : para;
    }
    if (cur) chunks.push({ source: sourceLabel, url, heading, text: cur });
  };
  for (const block of text.split(/\n\n/)) {
    const h = block.match(/^#{1,4}\s+(.+)$/);
    if (h && !block.includes("\n")) {
      flush();
      heading = h[1].trim();
    } else {
      buf.push(block);
    }
  }
  flush();
  if (chunks.length) chunks[0].lead = true;
  return chunks;
}

// Drop every excluded section: its heading and everything up to the next one.
function withoutExcluded(text) {
  let skipping = false;
  return text
    .split("\n")
    .filter((line) => {
      const h = line.match(/^#{1,4}\s+(.+)$/);
      if (h) skipping = APPROVED_CONTENT.excludedHeadings.includes(h[1].trim());
      return !skipping;
    })
    .join("\n");
}

// projects.md keeps its content in front matter. Read just the fields we need.
function readProjects(text) {
  const projects = [];
  let folded = null;
  for (const line of text.slice(3, text.indexOf("\n---", 3)).split("\n")) {
    const start = line.match(/^  - name:\s*(.+)$/);
    const field = line.match(/^    (\w+):\s*(.*)$/);
    if (start) {
      projects.push({ name: start[1].trim() });
      folded = null;
    } else if (field && projects.length) {
      const p = projects[projects.length - 1];
      folded = field[2].startsWith(">") ? field[1] : null;
      p[field[1]] = folded ? "" : field[2].trim();
    } else if (folded && line.trim()) {
      const p = projects[projects.length - 1];
      p[folded] = (p[folded] + " " + line.trim()).trim();
    }
  }
  return projects.map((p) => ({ ...p, desc: clean(p.desc || ""), url: p.demo || p.repo || p.url }));
}

const chunks = [];
let facts = "";
let projects = [];
for (const { file, url, label } of APPROVED_CONTENT.pages) {
  const source = readFileSync(join(repoRoot, file), "utf8");
  if (file === "projects.md") {
    projects = readProjects(source);
    for (const p of projects)
      chunks.push({ source: label, url, heading: p.name, text: `${p.name}: ${p.desc}${p.stack ? ` Built with ${p.stack}.` : ""}` });
    continue;
  }
  const body = clean(withoutExcluded(splitFrontmatter(source).body));
  if (file === "resume.md") facts = body.replace(/\*\*/g, "");
  chunks.push(...chunk(label, url, body));
}

const posts = [];
const postsDir = join(repoRoot, APPROVED_CONTENT.posts);
for (const f of readdirSync(postsDir)) {
  const m = f.match(/^(\d{4})-(\d{2})-(\d{2})-(.+)\.md$/);
  if (!m) continue;
  const { meta, body } = splitFrontmatter(readFileSync(join(postsDir, f), "utf8"));
  if (meta.published === "false") continue;
  const url = `/${m[1]}/${m[2]}/${m[3]}/${m[4]}.html`;
  const date = `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}, ${m[1]}`;
  const title = meta.title || m[4];
  const summary = shorten(meta.description || meta.excerpt || firstParagraph(body));
  posts.push({ key: `${m[1]}${m[2]}${m[3]}`, title, date, url, summary });
  chunks.push(...chunk(`Post "${title}" (${date})`, url, clean(body)));
}
posts.sort((a, b) => b.key.localeCompare(a.key));

const writingIndex = posts
  .map((p, i) => `${i + 1}. "${p.title}" (${p.date}) ${p.url}${i === 0 ? " [NEWEST]" : ""}\n   ${p.summary}`)
  .join("\n");

const projectList = projects.map((p) => `- ${p.name} (${p.url}): ${p.desc}`).join("\n");

const privateNames = resolve(here, "..", ".private-names.txt");
if (existsSync(privateNames)) {
  const everything = JSON.stringify([facts, projectList, writingIndex, chunks]).toLowerCase();
  const hits = readFileSync(privateNames, "utf8").split("\n").map((n) => n.trim()).filter(Boolean)
    .filter((n) => everything.includes(n.toLowerCase()));
  if (hits.length) {
    console.error(`STOPPED: ${hits.length} private name(s) found in the approved content. Nothing was written.`);
    process.exit(1);
  }
}

// One vector per section, so a question can be matched by meaning (see src/index.js).
const { pipeline } = await import("@huggingface/transformers");
const embed = await pipeline("feature-extraction", CHAT.search.buildModel, { dtype: "q8" });
const vectors = [];
for (const c of chunks) {
  const { data } = await embed(`${c.source}. ${c.heading}. ${c.text}`, { pooling: "cls", normalize: true });
  vectors.push(...Array.from(data, (x) => Math.max(-127, Math.min(127, Math.round(x * 400)))));
}

writeFileSync(
  out,
  `// Auto-generated by scripts/build-context.mjs. Do not edit by hand.\n` +
    `// Source: APPROVED_CONTENT in assets/js/ask-david-config.js\n` +
    `export const FACTS = ${JSON.stringify(facts)};\n` +
    `export const PROJECTS = ${JSON.stringify(projectList)};\n` +
    `export const WRITING_INDEX = ${JSON.stringify(writingIndex)};\n` +
    `export const SITE_CHUNKS = ${JSON.stringify(chunks)};\n` +
    `export const CHUNK_VECTORS = ${JSON.stringify(Buffer.from(Int8Array.from(vectors)).toString("base64"))};\n`
);
writeFileSync(
  resolve(here, "..", "approved-content.md"),
  `# Everything Ask David is allowed to know\n\n` +
    `Generated by \`npm run build:context\`. To change it, edit the site or APPROVED_CONTENT in\n` +
    `\`assets/js/ask-david-config.js\`, then rebuild.\n\n` +
    `Left out on purpose: ${APPROVED_CONTENT.excludedHeadings.map((h) => `the "${h}" section`).join(", ")}.\n\n` +
    `Also allowed: David's public email, GitHub and LinkedIn addresses.\n\n` +
    `## Published posts, in full\n\n` + posts.map((p) => `- ${p.title} (${p.date}): ${SITE.origin}${p.url}`).join("\n") + "\n\n" +
    chunks.filter((c) => !c.source.startsWith("Post "))
      .map((c) => `## ${c.source}${c.heading ? `: ${c.heading}` : ""}\n\n${c.text}`).join("\n\n") + "\n"
);

const total = chunks.reduce((n, c) => n + c.text.length, 0);
console.log(`built ${out}`);
console.log(`  ${posts.length} posts, ${projects.length} projects, ${chunks.length} sections, ${total} characters`);
