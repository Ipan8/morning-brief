// Netlify Function: POST /api/rollup
// Second AI moment — Netlify AI Gateway turns the saved daily briefs into a
// week rollup. Same pattern as brief.js: OpenAI SDK with NO arguments
// (gateway injects credentials at runtime), gpt-5-mini first, gpt-4.1-mini
// fallback, honest labelled template when the gateway is unavailable.

import OpenAI from "openai";

const MODELS = ["gpt-5-mini", "gpt-4.1-mini"];
const MAX_TOKENS = 1000;

export default async (req) => {
  if (req.method !== "POST") {
    return Response.json({ error: "POST only" }, { status: 405 });
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const entries = Array.isArray(body?.entries) ? body.entries : [];
  const cleanEntries = entries
    .filter((e) => e && typeof e === "object")
    .slice(0, 7)
    .map((e) => ({
      date: String(e.date || "").slice(0, 10),
      standup: String(e.standup || "").slice(0, 600),
      risks: Array.isArray(e.risks)
        ? e.risks.slice(0, 6).map((r) => ({
            item: String(r?.item ?? "").slice(0, 120),
            level: String(r?.level ?? "medium").slice(0, 10),
          }))
        : [],
      sample: Boolean(e.sample),
    }))
    .filter((e) => e.standup);

  if (cleanEntries.length < 1) {
    return Response.json({ error: "No briefs to roll up yet — write at least one daily brief first." }, { status: 400 });
  }
  if (JSON.stringify(body).length > 16384) {
    return Response.json({ error: "Payload too large" }, { status: 413 });
  }

  const gatewayReady = Boolean(process.env.OPENAI_API_KEY && process.env.OPENAI_BASE_URL);
  if (gatewayReady) {
    const ai = await tryGateway(cleanEntries);
    if (ai) return Response.json(ai);
  }

  return Response.json({
    ...templateRollup(cleanEntries),
    ai: false,
    model: null,
    note: gatewayReady
      ? "AI Gateway call failed — showing a preview rollup built from your saved briefs. Deploy on Netlify to enable the AI rollup."
      : "Preview rollup — deploy on Netlify to enable the AI rollup.",
    meta: { primitive: "netlify-ai-gateway", status: "fallback-template" },
  });
};

async function tryGateway(entries) {
  const client = new OpenAI(); // reads injected OPENAI_API_KEY + OPENAI_BASE_URL
  const prompt = buildPrompt(entries);
  let lastError = null;

  for (const model of MODELS) {
    try {
      const res = await client.chat.completions.create({
        model,
        messages: [
          {
            role: "system",
            content:
              "You write week-in-review summaries for software developers from their daily standup briefs. Return ONLY valid JSON, no markdown, no code fences. Use ONLY the facts in the briefs — never invent shipped work, people, or numbers. Write in English.",
          },
          { role: "user", content: prompt },
        ],
        max_tokens: MAX_TOKENS,
        temperature: 0.7,
        response_format: { type: "json_object" },
      });
      const text = res.choices?.[0]?.message?.content || "";
      const parsed = JSON.parse(text);
      const rollup = validateRollup(parsed);
      if (!rollup) throw new Error("Gateway returned an unexpected shape");
      return {
        ...rollup,
        ai: true,
        model,
        meta: { primitive: "netlify-ai-gateway", status: "live" },
      };
    } catch (err) {
      lastError = err;
      console.error(`[rollup] model ${model} failed:`, err?.message || err);
    }
  }
  console.error("[rollup] all gateway models failed:", lastError?.message || lastError);
  return null;
}

function validateRollup(parsed) {
  if (!parsed || typeof parsed !== "object") return null;
  if (typeof parsed.headline !== "string" || !parsed.headline.trim()) return null;
  if (!Array.isArray(parsed.shipped) || parsed.shipped.length < 1) return null;
  if (!Array.isArray(parsed.stalled)) return null;
  if (typeof parsed.lesson !== "string" || !parsed.lesson.trim()) return null;
  if (typeof parsed.nextFocus !== "string" || !parsed.nextFocus.trim()) return null;
  return {
    headline: parsed.headline.slice(0, 160),
    shipped: parsed.shipped.slice(0, 5).map((s) => String(s).slice(0, 160)).filter(Boolean),
    stalled: parsed.stalled.slice(0, 5).map((s) => String(s).slice(0, 160)).filter(Boolean),
    lesson: parsed.lesson.slice(0, 300),
    nextFocus: parsed.nextFocus.slice(0, 300),
  };
}

function buildPrompt(entries) {
  const lines = entries.map((e, i) => {
    const riskText = e.risks.length
      ? ` Risks: ${e.risks.map((r) => `${r.item} (${r.level})`).join("; ")}.`
      : "";
    return `Day ${i + 1} (${e.date || "undated"}): ${e.standup}${riskText}`;
  });
  return [
    "Write a week rollup from these daily standup briefs:",
    "",
    ...lines,
    "",
    "Return JSON with exactly these keys:",
    '- "headline": one punchy sentence for the whole week (max 12 words).',
    '- "shipped": 3–5 short items of what actually got done this week, each one line.',
    '- "stalled": 0–4 short items of what got stuck or slipped, each one line. Empty array if nothing stalled.',
    '- "lesson": one sentence — the one lesson this week taught.',
    '- "nextFocus": one or two sentences — what next week should focus on, grounded in what stalled or what is still open.',
  ].join("\n");
}

// Deterministic template rollup — used ONLY when the gateway is unavailable.
// Built from the saved briefs only; nothing invented. Labelled ai: false.
function templateRollup(entries) {
  const shipped = [];
  for (const e of entries) {
    const firstLine = e.standup.split("\n").find((l) => /yesterday/i.test(l)) || e.standup.split("\n")[0];
    const cleaned = firstLine.replace(/^Yesterday:\s*/i, "").trim();
    // Capitalise: standup lines often start lowercase ("fixed the…") and a
    // lowercase list item reads like a typo in the rollup.
    const sentence = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
    if (sentence && !shipped.includes(sentence)) shipped.push(sentence);
    if (shipped.length >= 5) break;
  }
  const stalled = [];
  for (const e of entries) {
    for (const r of e.risks) {
      if (r.level === "high" || r.level === "medium") {
        const item = `${r.item} (${r.level})`;
        if (!stalled.includes(item)) stalled.push(item);
      }
    }
    if (stalled.length >= 4) break;
  }
  const highCount = entries.reduce((n, e) => n + e.risks.filter((r) => r.level === "high").length, 0);
  return {
    headline: entries.length >= 5
      ? `A full week of briefs — ${shipped.length} things moved, ${stalled.length} still stuck.`
      : `${entries.length} brief${entries.length === 1 ? "" : "s"} in the log — here's the week so far.`,
    shipped: shipped.length ? shipped : ["Nothing recorded as shipped yet — the briefs were light this week."],
    stalled,
    lesson: highCount > 0
      ? "The week's blockers were the real story — flagging them early would have saved the most time."
      : "Small, steady progress beats a heroic day — the briefs show the work compounding.",
    nextFocus: stalled.length
      ? `Clear the stuck items first — ${stalled[0]} — then pick the one task that moves the week forward.`
      : "Keep the momentum: pick the biggest open item from the last brief and finish it first.",
  };
}

export const config = { path: "/api/rollup" };
