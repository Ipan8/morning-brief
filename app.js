// Morning Brief — frontend.
// Flow: three lines + tone -> POST /api/brief (Netlify Function -> Netlify AI
// Gateway) -> standup + plan + risk radar. Briefs save to a Week Log in
// localStorage; POST /api/rollup turns the week into a rollup.
// No login, nothing stored on a server. Sample week uses bundled demo data.

const $ = (id) => document.getElementById(id);

const STORAGE_KEY = "morning-brief-week-v1";
let tone = "crisp";
let currentBrief = null; // { standup, plan, risks, weekHint, ai, model, note }
let currentInputs = null; // { yesterday, today, blockers }
let currentRollup = null;

const views = {
  today: $("view-today"),
  loading: $("view-loading"),
  error: $("view-error"),
  brief: $("view-brief"),
  week: $("view-week"),
};

function show(name) {
  for (const [key, el] of Object.entries(views)) el.hidden = key !== name;
  const inWeek = name === "week";
  $("tab-today").classList.toggle("is-active", !inWeek);
  $("tab-week").classList.toggle("is-active", inWeek);
  $("tab-today").setAttribute("aria-selected", String(!inWeek));
  $("tab-week").setAttribute("aria-selected", String(inWeek));
}

function setStep(step, state) {
  const li = document.querySelector(`#loading-steps [data-step="${step}"]`);
  if (!li) return;
  li.classList.remove("is-active", "is-done");
  if (state) li.classList.add(state);
}

function setTone(next, { regenerate = false } = {}) {
  tone = next;
  document.querySelectorAll("[data-tone]").forEach((b) =>
    b.classList.toggle("is-active", b.dataset.tone === next),
  );
  document.querySelectorAll("[data-retone]").forEach((b) =>
    b.classList.toggle("is-active", b.dataset.retone === next),
  );
  if (regenerate && currentInputs) generateBrief(currentInputs, next);
}

// ---- Tabs ----
$("tab-today").addEventListener("click", () => show(currentBrief ? "brief" : "today"));
$("tab-week").addEventListener("click", () => { renderWeek(); show("week"); });
$("brand-home").addEventListener("click", (e) => { e.preventDefault(); show(currentBrief ? "brief" : "today"); });

// ---- Tone ----
document.querySelectorAll("[data-tone]").forEach((btn) =>
  btn.addEventListener("click", () => setTone(btn.dataset.tone)),
);
document.querySelectorAll("[data-retone]").forEach((btn) =>
  btn.addEventListener("click", () => setTone(btn.dataset.retone, { regenerate: true })),
);

// ---- Generate ----
$("form-brief").addEventListener("submit", (e) => {
  e.preventDefault();
  const inputs = {
    yesterday: $("input-yesterday").value.trim(),
    today: $("input-today").value.trim(),
    blockers: $("input-blockers").value.trim(),
  };
  const err = $("form-error");
  if (!inputs.yesterday && !inputs.today) {
    err.textContent = "Tell us at least one thing: what you did yesterday or what you plan today.";
    err.hidden = false;
    return;
  }
  err.hidden = true;
  generateBrief(inputs, tone);
});

$("btn-retry").addEventListener("click", () => show("today"));
$("btn-new").addEventListener("click", () => { show("today"); });
$("btn-to-week").addEventListener("click", () => { renderWeek(); show("week"); });
$("btn-error-sample").addEventListener("click", loadSampleWeek);

async function generateBrief(inputs, useTone) {
  currentInputs = inputs;
  show("loading");
  setStep("read", "is-active");
  // Visible steps: read -> write -> plan -> risks. The fetch runs in parallel;
  // steps advance on a timer so the user sees progress even on a fast response.
  const stepTimer = advanceSteps();
  let brief;
  try {
    const res = await fetch("/api/brief", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...inputs, tone: useTone }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Brief failed (${res.status}).`);
    brief = data;
  } catch (err) {
    stopSteps();
    showError(err.message || "Something went wrong.");
    return;
  }
  stopSteps();
  setStep("read", "is-done");
  setStep("write", "is-done");
  setStep("plan", "is-done");
  setStep("risks", "is-done");
  currentBrief = brief;
  saveToWeekLog(inputs, brief, useTone);
  renderBrief(brief);
  show("brief");
}

// The timer chain re-schedules itself on every tick, so the id returned by
// advanceSteps() goes stale after the first tick. Track the LATEST id in one
// shared variable so stopSteps() can always cancel the chain.
let stepTimer = 0;

function advanceSteps() {
  const order = ["read", "write", "plan", "risks"];
  let i = 0;
  const tick = () => {
    if (i > 0) setStep(order[i - 1], "is-done");
    if (i < order.length) {
      setStep(order[i], "is-active");
      i += 1;
      stepTimer = setTimeout(tick, 1400);
      return;
    }
    stepTimer = 0;
  };
  stepTimer = setTimeout(tick, 400);
}

function stopSteps() {
  clearTimeout(stepTimer);
  stepTimer = 0;
}

function showError(message) {
  $("error-text").textContent = message;
  show("error");
}

// ---- Render brief ----
function renderBrief(brief) {
  const today = new Date();
  $("brief-date").textContent = today.toLocaleDateString("en-US", {
    weekday: "long", month: "long", day: "numeric",
  });
  const badge = $("brief-ai-badge");
  if (brief.ai) {
    badge.textContent = `AI brief · ${brief.model || "Netlify AI Gateway"}`;
    badge.classList.remove("is-preview");
  } else {
    badge.textContent = "Preview brief";
    badge.classList.add("is-preview");
  }
  const note = $("brief-preview-note");
  if (brief.note) {
    note.textContent = brief.note;
    note.hidden = false;
  } else {
    note.hidden = true;
  }

  $("brief-standup").textContent = brief.standup || "";
  const planEl = $("brief-plan");
  planEl.innerHTML = "";
  (brief.plan || []).forEach((p) => {
    const li = document.createElement("li");
    const time = document.createElement("span");
    time.className = "plan-time";
    time.textContent = p.time || "";
    const body = document.createElement("div");
    const task = document.createElement("p");
    task.className = "plan-task";
    task.textContent = p.task || "";
    const why = document.createElement("p");
    why.className = "plan-why";
    why.textContent = p.why || "";
    body.append(task, why);
    li.append(time, body);
    planEl.appendChild(li);
  });

  const risksEl = $("brief-risks");
  risksEl.innerHTML = "";
  if (!brief.risks || brief.risks.length === 0) {
    const p = document.createElement("p");
    p.className = "risks-empty";
    p.textContent = "No blockers reported — clear runway.";
    risksEl.appendChild(p);
  } else {
    brief.risks.forEach((r) => {
      const li = document.createElement("li");
      const badgeEl = document.createElement("span");
      badgeEl.className = `risk-badge ${r.level || "medium"}`;
      badgeEl.textContent = r.level || "medium";
      const body = document.createElement("div");
      const item = document.createElement("p");
      item.className = "risk-item";
      item.textContent = r.item || "";
      const action = document.createElement("p");
      action.className = "risk-action";
      action.textContent = r.action || "";
      body.append(item, action);
      li.append(badgeEl, body);
      risksEl.appendChild(li);
    });
  }

  $("brief-week-hint").textContent = brief.weekHint || "";
  $("brief-saved-note").hidden = false;
  $("btn-copy").textContent = "Copy";
  $("btn-share").textContent = "Share";
  document.querySelectorAll("[data-retone]").forEach((b) =>
    b.classList.toggle("is-active", b.dataset.retone === tone),
  );
}

// ---- Copy / Share ----
async function copyText(text, btn, doneLabel) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
  }
  const original = btn.textContent;
  btn.textContent = doneLabel;
  setTimeout(() => { btn.textContent = original; }, 2000);
}

async function shareText(text, title) {
  if (navigator.share) {
    try { await navigator.share({ title, text, url: location.href }); return true; } catch { return false; }
  }
  return false;
}

$("btn-copy").addEventListener("click", () => {
  if (currentBrief) copyText(currentBrief.standup, $("btn-copy"), "Copied ✓");
});
$("btn-share").addEventListener("click", async () => {
  if (!currentBrief) return;
  const shared = await shareText(currentBrief.standup, "Morning Brief");
  if (!shared) copyText(currentBrief.standup, $("btn-share"), "Copied ✓");
});

// ---- Week Log (localStorage) ----
function loadWeekLog() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function storeWeekLog(entries) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(entries)); } catch { /* storage full/blocked */ }
  updateWeekCount();
}

function updateWeekCount() {
  const n = loadWeekLog().length;
  const el = $("week-count");
  el.textContent = String(n);
  el.hidden = n === 0;
}

function saveToWeekLog(inputs, brief, useTone) {
  const entries = loadWeekLog();
  const todayKey = new Date().toISOString().slice(0, 10);
  const entry = {
    id: `${todayKey}-${Date.now()}`,
    date: todayKey,
    yesterday: inputs.yesterday,
    today: inputs.today,
    blockers: inputs.blockers,
    tone: useTone,
    standup: brief.standup,
    plan: brief.plan,
    risks: brief.risks,
    ai: Boolean(brief.ai),
    sample: false,
  };
  const existing = entries.findIndex((e) => e.date === todayKey && !e.sample);
  if (existing >= 0) entries[existing] = entry;
  else entries.push(entry);
  storeWeekLog(entries);
}

function renderWeek() {
  const entries = loadWeekLog();
  updateWeekCount();
  const list = $("week-list");
  list.innerHTML = "";
  $("week-empty").hidden = entries.length !== 0;
  entries
    .slice()
    .sort((a, b) => (a.date < b.date ? 1 : -1))
    .forEach((e) => {
      const li = document.createElement("li");
      const meta = document.createElement("div");
      meta.className = "week-meta";
      const date = document.createElement("span");
      const d = new Date(`${e.date}T12:00:00`);
      date.innerHTML = `<strong>${d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })}</strong> · ${e.tone || "crisp"} tone`;
      meta.appendChild(date);
      if (e.sample) {
        const tag = document.createElement("span");
        tag.className = "sample-tag";
        tag.textContent = "Sample week";
        meta.appendChild(tag);
      }
      const standup = document.createElement("p");
      standup.className = "week-standup";
      standup.textContent = e.standup || "";
      li.append(meta, standup);
      if (e.risks && e.risks.length) {
        const risks = document.createElement("p");
        risks.className = "week-risks";
        risks.textContent = `Risks: ${e.risks.map((r) => `${r.item} (${r.level})`).join(" · ")}`;
        li.appendChild(risks);
      }
      list.appendChild(li);
    });
}

$("btn-clear-week").addEventListener("click", () => {
  const entries = loadWeekLog();
  if (entries.length > 0 && !window.confirm(`Clear your week log? This deletes ${entries.length} saved brief${entries.length === 1 ? "" : "s"} and can't be undone.`)) return;
  storeWeekLog([]);
  $("rollup-card").hidden = true;
  currentRollup = null;
  renderWeek();
});

// ---- Rollup ----
$("btn-rollup").addEventListener("click", async () => {
  const entries = loadWeekLog();
  const err = $("rollup-error");
  if (entries.length === 0) {
    err.textContent = "No briefs to roll up yet — write at least one daily brief first.";
    err.hidden = false;
    return;
  }
  err.hidden = true;
  const btn = $("btn-rollup");
  btn.disabled = true;
  btn.textContent = "Writing rollup…";
  // Hide the old rollup while the new one loads — never show a stale rollup
  // as if it were the current week (on the real gateway this takes 10–30s).
  $("rollup-card").hidden = true;
  try {
    const res = await fetch("/api/rollup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ entries }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Rollup failed (${res.status}).`);
    currentRollup = data;
    renderRollup(data);
  } catch (e) {
    err.textContent = e.message || "Something went wrong.";
    err.hidden = false;
  } finally {
    btn.disabled = false;
    btn.textContent = "Write week rollup";
  }
});

function renderRollup(rollup) {
  $("rollup-headline").textContent = rollup.headline || "Your week, rolled up.";
  const badge = $("rollup-ai-badge");
  if (rollup.ai) {
    badge.textContent = `AI rollup · ${rollup.model || "Netlify AI Gateway"}`;
    badge.classList.remove("is-preview");
  } else {
    badge.textContent = "Preview rollup";
    badge.classList.add("is-preview");
  }
  const note = $("rollup-preview-note");
  if (rollup.note) {
    note.textContent = rollup.note;
    note.hidden = false;
  } else {
    note.hidden = true;
  }
  const fill = (id, items, emptyText) => {
    const el = $(id);
    el.innerHTML = "";
    (items && items.length ? items : [emptyText]).forEach((s) => {
      const li = document.createElement("li");
      li.textContent = s;
      el.appendChild(li);
    });
  };
  fill("rollup-shipped", rollup.shipped, "Nothing recorded as shipped yet.");
  fill("rollup-stalled", rollup.stalled, "Nothing stalled — a clean week.");
  $("rollup-lesson").textContent = rollup.lesson || "";
  $("rollup-next").textContent = rollup.nextFocus || "";
  $("rollup-card").hidden = false;
  $("rollup-card").scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function rollupText() {
  if (!currentRollup) return "";
  const r = currentRollup;
  return [
    r.headline,
    "",
    "What shipped:",
    ...(r.shipped || []).map((s) => `• ${s}`),
    "",
    "What stalled:",
    ...(r.stalled && r.stalled.length ? r.stalled : ["Nothing stalled."]).map((s) => `• ${s}`),
    "",
    `One lesson: ${r.lesson}`,
    `Next week's focus: ${r.nextFocus}`,
  ].join("\n");
}

$("btn-copy-rollup").addEventListener("click", () => {
  if (currentRollup) copyText(rollupText(), $("btn-copy-rollup"), "Copied ✓");
});
$("btn-share-rollup").addEventListener("click", async () => {
  if (!currentRollup) return;
  const shared = await shareText(rollupText(), "Morning Brief — week rollup");
  if (!shared) copyText(rollupText(), $("btn-share-rollup"), "Copied ✓");
});

// ---- Sample week ----
async function loadSampleWeek() {
  // The sample week REPLACES the week log — never silently wipe the user's
  // own briefs. Ask first when real (non-sample) entries exist; a fresh or
  // sample-only log still loads in one click.
  const existing = loadWeekLog();
  if (existing.some((e) => !e.sample) && !window.confirm("Trying the sample week will replace your saved week with sample data. Continue?")) return;
  try {
    const res = await fetch("demo-week.json");
    if (!res.ok) throw new Error("Sample week failed to load.");
    const data = await res.json();
    const entries = (data.entries || []).map((e) => ({ ...e, sample: true }));
    storeWeekLog(entries);
    renderWeek();
    show("week");
    // Auto-run the rollup so the full product is visible in one click.
    $("btn-rollup").click();
  } catch (err) {
    showError(err.message || "Something went wrong.");
  }
}

$("btn-sample").addEventListener("click", loadSampleWeek);
$("btn-week-sample").addEventListener("click", loadSampleWeek);

updateWeekCount();
