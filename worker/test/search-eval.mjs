/**
 * Does search find the right part of the site when a question uses other words?
 * Compares keyword search alone with keyword and meaning together:
 *   npm run eval:search
 * Runs on this computer; uses none of the free daily allowance.
 */
import { readFileSync } from "node:fs";
import { pipeline } from "@huggingface/transformers";
import { CHAT } from "../../assets/js/ask-david-config.js";
import { retrieve } from "../src/index.js";

const questions = JSON.parse(readFileSync(new URL("./search-questions.json", import.meta.url), "utf8"));
const embed = await pipeline("feature-extraction", CHAT.search.buildModel, { dtype: "q8" });
const nameOf = (c) => `${c.source.replace(/ \(.*/, "")} > ${c.heading}`;
const alwaysSent = /^(Resume|Projects page) >/; // the resume and project list go with every question
const found = { keyword: 0, both: 0 };
for (const { q, sections } of questions) {
  const vector = Array.from((await embed(CHAT.search.questionPrefix + q, { pooling: "cls", normalize: true })).data);
  const ok = (chunks) => sections.some((s) => alwaysSent.test(s) || chunks.some((c) => nameOf(c) === s));
  const keyword = ok(retrieve(q, CHAT.excerptCharacters));
  const both = ok(retrieve(q, CHAT.excerptCharacters, vector));
  found.keyword += keyword;
  found.both += both;
  if (!keyword || !both) console.log(`keyword ${keyword ? "found " : "missed"}  both ${both ? "found " : "missed"}  ${q}`);
}
console.log(`\nRight section found: keyword ${found.keyword}, keyword and meaning ${found.both}, of ${questions.length} questions.`);
