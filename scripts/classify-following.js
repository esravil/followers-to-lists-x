// Usage:
//   node scripts/classify-following.js data/following.json data/lists.json > data/assignments.json
//
// - following.json: output from your scraper [{displayName, handle, description}, ...]
// - lists.json: e.g. ["solana","founders_builders","designers_product"]
//
// Requires: OPENAI_API_KEY in .env or exported in your shell

import "dotenv/config";
import fs from "node:fs/promises";

const FOLLOWING_PATH = process.argv[2];
const LISTS_PATH = process.argv[3];
if (!FOLLOWING_PATH || !LISTS_PATH) {
  console.error("Usage: node classify-following.js following.json lists.json > data/assignments.json");
  process.exit(1);
}

const OPENAI_API_KEY = process.env.OPENAI_API_KEY;
if (!OPENAI_API_KEY) {
  console.error("Missing OPENAI_API_KEY in environment. Please set it in your .env or export it.");
  process.exit(1);
}

const chunk = (arr, n) =>
  arr.reduce((a, _, i) => (i % n ? a : [...a, arr.slice(i, i + n)]), []);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const following = JSON.parse(await fs.readFile(FOLLOWING_PATH, "utf8"));
const lists = JSON.parse(await fs.readFile(LISTS_PATH, "utf8")); // array of strings

// Normalize: ensure every user has handle, name, and bio
const users = Array.from(
  new Map(
    following
      .filter((u) => u.handle)
      .map((u) => [
        u.handle.replace(/^@/, "").toLowerCase(),
        {
          username: u.handle.replace(/^@/, "").toLowerCase(),
          handle: "@" + u.handle.replace(/^@/, ""),
          name: u.displayName || "",
          bio: u.description || "",
        },
      ])
  ).values()
);

// ---------- OpenAI classifier ----------
async function classifyWithOpenAI(allUsers, listNames) {
  const out = [];
  const batches = chunk(allUsers, 50); // 50 users per request
  let batchIndex = 0;

  for (const batch of batches) {
    batchIndex++;
    console.error(
      `Processing batch ${batchIndex}/${batches.length} (${batch.length} users)...`
    );

    const system = {
      role: "system",
      content:
        "You are a precise categorizer. Only use the provided list names. Return strict JSON with an 'items' array containing classification results. Do not use any other key. No explanations."
    };

    const user = {
      role: "user",
      content: JSON.stringify({
        instructions: `
For each account, assign one or more tags from allowed_list_names.

Definitions:
- "solana": People or orgs in the Solana ecosystem, crypto/web3, blockchain developers, NFT folks.
- "founders_builders": Startup founders, entrepreneurs, investors, VCs, angels, anyone talking about building companies or products.
- "designers_product": UI/UX designers, product designers, Figma users, people in product thinking, design systems.

Only use these tags. If none fit, skip the account completely.
        `,
        allowed_list_names: listNames,
        items: batch.map((u) => ({
          username: u.username,
          handle: u.handle,
          name: u.name,
          bio: u.bio
        })),
      }),
    };

    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${OPENAI_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "gpt-5-nano",
        response_format: { type: "json_object" },
        messages: [system, user],
      }),
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`OpenAI error: ${res.status} ${text}`);
    }

    const data = await res.json();
    const content = data.choices[0]?.message?.content || "{}";

    // Debug: preview what model sent
    console.error(`Batch ${batchIndex} raw output preview:`, content.slice(0, 200) + "...");

    let parsed;
    try {
      parsed = JSON.parse(content);
    } catch {
      parsed = {};
    }

    // Accept either "items" (preferred) or "results" (fallback)
    const userResults = parsed.items || parsed.results || [];

    console.error(
      `Batch ${batchIndex} classified ${userResults.length} users.`
    );

    if (Array.isArray(userResults)) out.push(...userResults);
    await sleep(300);
  }

  // Attach handles back
  const map = new Map(allUsers.map((u) => [u.username, u.handle]));
  return out.map((x) => ({
    ...x,
    handle: map.get(x.username) || "@" + x.username,
  }));
}

// ---------- main ----------
console.error(`Starting classification for ${users.length} users...`);
const raw = await classifyWithOpenAI(users, lists);

// Build assignments: { listName: ["@handle", ...], ... }
const assignments = {};
for (const L of lists) assignments[L] = [];
for (const item of raw) {
  const allowed = (item.tags || []).filter((t) => lists.includes(t));
  for (const t of allowed) {
    if (!assignments[t]) assignments[t] = [];
    assignments[t].push(item.handle);
  }
}

// Dedupe + sort
for (const k of Object.keys(assignments)) {
  assignments[k] = Array.from(new Set(assignments[k].map((h) => h.toLowerCase())))
    .map((h) => (h.startsWith("@") ? h : "@" + h))
    .sort();
}

console.error("Classification complete. Writing assignments.json...");
process.stdout.write(JSON.stringify(assignments, null, 2));
