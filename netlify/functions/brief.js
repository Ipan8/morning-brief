// Netlify Function: POST /api/brief
// Core feature — Netlify AI Gateway writes the morning brief.
// The OpenAI SDK is instantiated with NO arguments: on Netlify, the AI Gateway
// injects OPENAI_API_KEY + OPENAI_BASE_URL at runtime (Functions only, never the browser).
// Locally / before the first production deploy those env vars are absent, so the
// function returns an honest, clearly-labelled template brief instead of
// pretending to be AI. The UI shows a "Preview brief" badge in that case.
//
// Model choice: only models from the gateway catalog. gpt-5-mini first (fast, cheap),
// gpt-4.1-mini as fallback. If both fail, template fallback (ai: false).

import OpenAI from "openai";

const MODELS = ["gpt-5-mini", "gpt-4.1-mini"];
const MAX_TOKENS = 1200;
const TONES = ["crisp", "warm", "blunt"];
const TIME_BLOCKS = ["09:00–10:30", "10:45–12:15", "13:00–14:30", "14:45–16:00", "16:15–17:00"];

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

  const yesterday = clean(body?.yesterday);
  const today = clean(body?.today);
  const blockers = clean(body?.blockers);
  const tone = TONES.includes(body?.tone) ? body.tone : "crisp";

  if (!yesterday && !today) {
    return Response.json(
      { error: "Tell us at least one thing: what you did yesterday or what you plan today." },
      { status: 400 },
    );
  }
  if (JSON.stringify(body).length > 8192) {
    return Response.json({ error: "Input too large" }, { status: 413 });
  }

  const input = { yesterday, today, blockers, tone };

  const gatewayReady = Boolean(process.env.OPENAI_API_KEY && process.env.OPENAI_BASE_URL);
  if (gatewayReady) {
    const ai = await tryGateway(input);
    if (ai) return Response.json(ai);
    // Gateway present but the call failed: fall through to the labelled template.
  }

  return Response.json({
    ...templateBrief(input),
    ai: false,
    model: null,
    note: gatewayReady
      ? "AI Gateway call failed — showing a preview brief built from your own words. Deploy on Netlify to enable the AI brief."
      : "Preview brief — deploy on Netlify to enable the AI brief.",
    meta: { primitive: "netlify-ai-gateway", status: "fallback-template" },
  });
};

async function tryGateway(input) {
  const client = new OpenAI(); // reads injected OPENAI_API_KEY + OPENAI_BASE_URL
  const prompt = buildPrompt(input);
  let lastError = null;

  for (const model of MODELS) {
    try {
      const res = await client.chat.completions.create({
        model,
        messages: [
          {
            role: "system",
            content:
              "You write morning standup briefs for software developers. Return ONLY valid JSON, no markdown, no code fences. Use ONLY the facts given — never invent tasks, people, dates, or numbers. Write in English. Keep every field short and concrete.",
          },
          { role: "user", content: prompt },
        ],
        max_tokens: MAX_TOKENS,
        temperature: 0.7,
        response_format: { type: "json_object" },
      });
      const text = res.choices?.[0]?.message?.content || "";
      const parsed = JSON.parse(text);
      const brief = validateBrief(parsed);
      if (!brief) throw new Error("Gateway returned an unexpected shape");
      return {
        ...brief,
        ai: true,
        model,
        tone: input.tone,
        meta: { primitive: "netlify-ai-gateway", status: "live" },
      };
    } catch (err) {
      lastError = err;
      console.error(`[brief] model ${model} failed:`, err?.message || err);
    }
  }
  console.error("[brief] all gateway models failed:", lastError?.message || lastError);
  return null;
}

function validateBrief(parsed) {
  if (!parsed || typeof parsed !== "object") return null;
  if (typeof parsed.standup !== "string" || !parsed.standup.trim()) return null;
  if (!Array.isArray(parsed.plan) || parsed.plan.length < 1) return null;
  if (!Array.isArray(parsed.risks)) return null;
  const plan = parsed.plan.slice(0, 5).map((p) => ({
    time: String(p?.time ?? "").slice(0, 30),
    task: String(p?.task ?? "").slice(0, 140),
    why: String(p?.why ?? "").slice(0, 200),
  })).filter((p) => p.task);
  if (plan.length < 1) return null;
  const risks = parsed.risks.slice(0, 6).map((r) => ({
    item: String(r?.item ?? "").slice(0, 140),
    level: ["low", "medium", "high"].includes(r?.level) ? r.level : "medium",
    action: String(r?.action ?? "").slice(0, 200),
  })).filter((r) => r.item);
  return {
    standup: parsed.standup.slice(0, 1200),
    plan,
    risks,
    weekHint: String(parsed.weekHint ?? "").slice(0, 240),
  };
}

function buildPrompt(input) {
  const toneLine = {
    crisp: "Tone: CRISP — short factual sentences, no filler, every word earns its place.",
    warm: "Tone: WARM — supportive, encouraging, a good teammate on a Monday morning.",
    blunt: "Tone: BLUNT — honest, direct, no sugar-coating. Call out what is stuck and what matters.",
  }[input.tone];
  return [
    toneLine,
    "",
    "Write a morning brief from these three lines:",
    `Yesterday: ${input.yesterday || "(nothing noted)"}`,
    `Today: ${input.today || "(nothing noted)"}`,
    `Blockers: ${input.blockers || "(none reported)"}`,
    "",
    "Return JSON with exactly these keys:",
    '- "standup": a 3–5 line message, ready to paste into Slack. First person, present tense. Start with what shipped yesterday, then what is planned today, then blockers if any. No greeting, no sign-off.',
    '- "plan": 3–5 time-blocks for today, each {"time": "HH:MM–HH:MM", "task": "one concrete task", "why": "one sentence: why this task first / why now"}. Order by priority, not by clock. Cover the work named in "Today" first; do not invent meetings or tasks that were not mentioned.',
    '- "risks": one item per blocker, each {"item": "the blocker in a few words", "level": "low" | "medium" | "high", "action": "one concrete next step to unblock it"}. If no blockers were reported, return an empty array.',
    '- "weekHint": one sentence tying today to the rest of the week.',
  ].join("\n");
}

// Deterministic template brief — used ONLY when the gateway is unavailable.
// Every line is built from the user's own words; nothing is invented. Labelled ai: false.
function templateBrief(input) {
  const todayTasks = splitItems(input.today);
  const blockerItems = splitItems(input.blockers);

  const standupLines = [];
  if (input.yesterday) standupLines.push(`Yesterday: ${input.yesterday}`);
  if (input.today) standupLines.push(`Today: ${input.today}`);
  if (input.blockers) standupLines.push(`Blockers: ${input.blockers}`);
  else standupLines.push("Blockers: none — clear runway.");
  const standup = toneWrap(standupLines.join("\n"), input.tone);

  const plan = todayTasks.slice(0, 4).map((task, i) => ({
    time: TIME_BLOCKS[i],
    task: cap(task),
    why: i === 0
      ? "First priority — it moves today forward the most."
      : "Next in line once the top priority is done.",
  }));
  if (plan.length === 0) {
    plan.push({
      time: TIME_BLOCKS[0],
      task: "Plan the day — pick the one task that matters most and start there.",
      why: "No tasks were listed for today, so the first job is choosing one.",
    });
  }

  const risks = blockerItems.slice(0, 6).map((item) => ({
    item: cap(item),
    level: riskLevel(item),
    action: riskAction(item),
  }));

  return {
    standup,
    plan,
    risks,
    weekHint: input.today
      ? `Today's focus — ${cap(todayTasks[0] || input.today)} — sets the tone for the rest of the week.`
      : "A light day on paper — use it to clear the small things before they grow.",
    tone: input.tone,
  };
}

function toneWrap(text, tone) {
  if (tone === "warm") return `${text}\nGood luck today — you've got this.`;
  if (tone === "blunt") return `${text}\nNo excuses. Get the first one done.`;
  return text;
}

function splitItems(text) {
  if (!text) return [];
  return text.split(/[\n;,]+/).map((s) => s.trim()).filter(Boolean);
}

function riskLevel(item) {
  const s = item.toLowerCase();
  if (/(waiting|blocked|down|outage|no access|approval|stuck|broken)/.test(s)) return "high";
  if (/(review|feedback|depend|access|meeting|deploy)/.test(s)) return "medium";
  return "low";
}

function riskAction(item) {
  const s = item.toLowerCase();
  if (/waiting|approval|review/.test(s)) return "Ping the person who owns it and set a deadline for the answer.";
  if (/down|outage|broken/.test(s)) return "Escalate to the on-call owner now — don't wait for the standup to end.";
  if (/access/.test(s)) return "Request access today and work on something else until it lands.";
  return "Name the owner, ask for what you need, and move on to unblocked work.";
}

function cap(s) {
  const t = String(s || "").trim();
  return t.charAt(0).toUpperCase() + t.slice(1);
}

function clean(v) {
  return typeof v === "string" ? v.trim().slice(0, 500) : "";
}

export const config = { path: "/api/brief" };
