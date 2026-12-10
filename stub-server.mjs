// Stub OpenAI-compatible server — stands in for the Netlify AI Gateway locally.
// The Function's OpenAI SDK points here via OPENAI_BASE_URL. Returns a canned,
// valid chat-completions response whose content is a real brief/rollup JSON
// derived from the prompt's input lines (not hard-coded numbers).
// Usage: node stub-server.mjs [port]   (default 8788)
import { createServer } from "node:http";

const port = Number(process.argv[2] || 8788);

const TIME_BLOCKS = ["09:00–10:30", "10:45–12:15", "13:00–14:30", "14:45–16:00", "16:15–17:00"];

function splitItems(text) {
  if (!text) return [];
  return text.split(/[\n;,]+/).map((s) => s.trim()).filter(Boolean);
}

function cap(s) {
  const t = String(s || "").trim();
  return t.charAt(0).toUpperCase() + t.slice(1);
}

function riskLevel(item) {
  const s = item.toLowerCase();
  if (/(waiting|blocked|down|outage|no access|approval|stuck|broken)/.test(s)) return "high";
  if (/(review|feedback|depend|access|meeting|deploy)/.test(s)) return "medium";
  return "low";
}

function buildBrief(prompt) {
  const yesterdayRaw = (prompt.match(/Yesterday: (.*)/) || [])[1] || "";
  const todayRaw = (prompt.match(/Today: (.*)/) || [])[1] || "";
  const blockersRaw = (prompt.match(/Blockers: (.*)/) || [])[1] || "";
  const yesterday = yesterdayRaw === "(nothing noted)" ? "" : yesterdayRaw;
  const today = todayRaw === "(nothing noted)" ? "" : todayRaw;
  const blockers = blockersRaw === "(none reported)" ? "" : blockersRaw;
  const isWarm = /Tone: WARM/.test(prompt);
  const isBlunt = /Tone: BLUNT/.test(prompt);

  const standupLines = [];
  if (yesterday) standupLines.push(`Yesterday: ${yesterday}`);
  if (today) standupLines.push(`Today: ${today}`);
  if (blockers) standupLines.push(`Blockers: ${blockers}`);
  else standupLines.push("Blockers: none — clear runway.");
  let standup = standupLines.join("\n");
  if (isWarm) standup += "\nGood luck today — you've got this.";
  if (isBlunt) standup += "\nNo excuses. Get the first one done.";

  const tasks = splitItems(today);
  const plan = tasks.slice(0, 4).map((task, i) => ({
    time: TIME_BLOCKS[i],
    task: cap(task),
    why: i === 0
      ? "First priority — it moves today forward the most."
      : "Next in line once the top priority is done.",
  }));
  if (!plan.length) {
    plan.push({
      time: TIME_BLOCKS[0],
      task: "Plan the day — pick the one task that matters most and start there.",
      why: "No tasks were listed for today, so the first job is choosing one.",
    });
  }

  const risks = splitItems(blockers).slice(0, 6).map((item) => ({
    item: cap(item),
    level: riskLevel(item),
    action: /waiting|approval|review/.test(item.toLowerCase())
      ? "Ping the person who owns it and set a deadline for the answer."
      : "Name the owner, ask for what you need, and move on to unblocked work.",
  }));

  return {
    standup,
    plan,
    risks,
    weekHint: today
      ? `Today's focus — ${cap(tasks[0] || today)} — sets the tone for the rest of the week.`
      : "A light day on paper — use it to clear the small things before they grow.",
  };
}

function buildRollup(prompt) {
  // Day entries span multiple lines (standups contain newlines), so split the
  // prompt into per-day sections first, then parse each section.
  const sections = prompt
    .split(/(?=^Day \d+ \()/m)
    .filter((s) => /^Day \d+/.test(s));
  const shipped = [];
  const stalled = [];
  for (const section of sections) {
    const body = section.replace(/^Day \d+ \([^)]*\): /, "");
    const [standupPart, riskPart] = body.split(" Risks: ");
    const first = standupPart.split("\n")[0].replace(/^Yesterday:\s*/i, "").trim();
    // Capitalise: standup lines often start lowercase ("fixed the…") and a
    // lowercase list item reads like a typo in the rollup.
    const sentence = first.charAt(0).toUpperCase() + first.slice(1);
    if (sentence && !shipped.includes(sentence)) shipped.push(sentence);
    if (riskPart) {
      // The last section also carries the trailing "Return JSON..." instructions
      // after a blank line — cut them off before parsing risks.
      const riskText = riskPart.split("\n\n")[0];
      for (const r of splitItems(riskText.replace(/\.$/, ""))) {
        const level = riskLevel(r);
        if (level !== "low") {
          const item = `${cap(r.replace(/\.\s*$/, "").replace(/\s*\((low|medium|high)\)\s*$/i, ""))} (${level})`;
          if (!stalled.includes(item)) stalled.push(item);
        }
      }
    }
    if (shipped.length >= 5 && stalled.length >= 4) break;
  }
  const dayCount = sections.length;
  return {
    headline: dayCount >= 5
      ? `A full week of briefs — ${shipped.length} things moved, ${stalled.length} still stuck.`
      : `${dayCount} brief${dayCount === 1 ? "" : "s"} in the log — here's the week so far.`,
    shipped: shipped.length ? shipped : ["Nothing recorded as shipped yet."],
    stalled,
    lesson: stalled.length
      ? "The week's blockers were the real story — flagging them early would have saved the most time."
      : "Small, steady progress beats a heroic day — the briefs show the work compounding.",
    nextFocus: stalled.length
      ? `Clear the stuck items first — ${stalled[0]} — then pick the one task that moves the week forward.`
      : "Keep the momentum: pick the biggest open item from the last brief and finish it first.",
  };
}

const server = createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString("utf8");
  console.log(`[stub] ${req.method} ${req.url}`);
  if (req.url !== "/v1/chat/completions" || req.method !== "POST") {
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "not found" }));
    return;
  }
  let body = {};
  try { body = JSON.parse(raw); } catch { /* ignore */ }
  const prompt = (body.messages || []).map((m) => m.content || "").join("\n");
  const isRollup = /Write a week rollup/.test(prompt);
  const content = isRollup ? buildRollup(prompt) : buildBrief(prompt);
  console.log(`[stub] -> ${isRollup ? "rollup" : "brief"} JSON (${Object.keys(content).length} keys)`);

  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({
    id: "chatcmpl-stub",
    object: "chat.completion",
    created: Math.floor(Date.now() / 1000),
    model: body.model || "gpt-5-mini",
    choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify(content) }, finish_reason: "stop" }],
    usage: { prompt_tokens: 100, completion_tokens: 200, total_tokens: 300 },
  }));
});

server.listen(port, () => console.log(`[stub] OpenAI-compatible stub: http://127.0.0.1:${port}/v1`));
