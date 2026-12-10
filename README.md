# Morning Brief

**Three lines in, your whole workday out.** Type three short lines about your day — yesterday, today, blockers — and AI writes your standup, your plan, and your risk radar, ready to paste into Slack. Your daily briefs save to a Week Log in the browser, and one click rolls the week up into a summary.

Built for **Netlify Unwrapped, Track 2 (Work tools)**. The core feature is the **Netlify AI Gateway**: the standup, plan, risk radar, and week rollup are all written by an LLM through Netlify Functions. No login, no signup, free.

## How it works

1. Type three short lines (Yesterday / Today / Blockers) and pick a tone: **Crisp**, **Warm**, or **Blunt**.
2. Click **Write my brief** → `POST /api/brief` → a Netlify Function calls the Netlify AI Gateway (OpenAI SDK, instantiated with no arguments — Netlify injects the credentials at runtime) and returns JSON: `standup`, `plan` (time-blocks with reasons), `risks` (each blocker with a low/medium/high level and an action), `weekHint`.
3. The brief saves to the **Week Log** (localStorage, per day, no account).
4. Tab **Week** → **Write week rollup** → `POST /api/rollup` → the gateway writes the week summary (what shipped, what stalled, one lesson, next week's focus).
5. **Try a sample week** loads a labelled demo week so the full product is visible in one click, without typing anything.

If the gateway is not active yet (local preview, or before the first production deploy), the Functions return a clearly-labelled template brief built from your own words (`ai: false`) and the UI shows a "Preview brief" badge. The app never pretends to be AI when it is a template.

## Run locally

```bash
npm install
```

Then start the local AI Gateway stub and the dev server (two terminals, or one command):

```bash
# Terminal 1 — stub gateway (OpenAI-compatible, port 8788)
node stub-server.mjs 8788

# Terminal 2 — dev server (static site + /api/brief + /api/rollup, port 8888)
OPENAI_API_KEY=dummy OPENAI_BASE_URL=http://127.0.0.1:8788/v1 node dev-server.mjs 8888
```

Open http://127.0.0.1:8888

Or in one line:

```bash
npm run dev
```

To see the honest template fallback instead of the stub AI, run the dev server without the gateway env vars:

```bash
node dev-server.mjs 8888
```

## Deploy to Netlify

1. Push this repo to GitHub.
2. In Netlify: **Add new site → Import an existing project** → pick the repo. The `netlify.toml` already sets the publish directory (`.`) and the Functions directory (`netlify/functions`).
3. Deploy. After the **first production deploy**, the AI Gateway activates automatically — no keys to paste, no extra config. The Functions use `new OpenAI()` with no arguments; Netlify injects `OPENAI_API_KEY` + `OPENAI_BASE_URL` at runtime.

## Project layout

```
index.html                  Landing + brief form + Week Log
styles.css                  "Morning desk" design (warm paper, teal accent)
app.js                      Flow, tabs, Week Log (localStorage), copy/share
demo-week.json              Labelled sample week
netlify/functions/brief.js  POST /api/brief  — gateway + template fallback
netlify/functions/rollup.js POST /api/rollup — gateway + template fallback
netlify.toml                Publish dir + Functions dir
stub-server.mjs             Local OpenAI-compatible gateway stub (port 8788)
dev-server.mjs              Local dev server (static + /api/* routes, port 8888)
```

## Notes

- All UI text and generated output is in English.
- No user data leaves the browser except the three lines you type, sent to the site's own Function to generate the brief.
- License: MIT.
