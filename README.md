# LabPal · Multi-Agent Lab Scheduling Partner

**LabPal** pairs each university lab researcher with an isolated personal AI partner, while a deterministic **Agent-to-Agent Negotiation Protocol** resolves shared instrument clashes without exposing private chats or personal reasons.

## Quick Start

**[Open LabPal online](https://yyuwei66-sketch.github.io/LabPal/)**

The GitHub Pages demo runs scheduling and negotiation in your browser. Try it without an API key. Open **Appearance** in the top bar to choose System, Light or Dark, change the accent and set the interface font. Your browser remembers these preferences when local storage is available.

### Run the Node.js server locally

Use the local server for server-side OpenRouter requests and cloud speech. Set `OPENROUTER_API_KEY` in your environment to enable OpenRouter. From the repository folder, run

```powershell
node server.cjs
```

Keep that terminal running and open `http://localhost:3000` on the same computer. For an offline demo, open `index.html` directly.

## Architecture

- **[engine.js](engine.js)** — Hard chemistry lab constraint validator and half-hour slot scheduler across a two-week (10-weekday, 08:00–18:00) horizon.
- **[agents.js](agents.js)** — Unified `AuraAgent` class instantiated once per student (**Aisha Rahman**, **Chen Wei Jie**, **Nurul Huda**). Enforces the **Human ↔ Agent Partner Protocol** (`Idle` → `Listening` → `Thinking` → `ReadBack` → `Negotiating`), private cost scoring, and the privacy filter (`sharePacket`).
- **[negotiate.js](negotiate.js)** — **Agent ↔ Agent Protocol Referee** with strict no-free-text envelope validation, multi-round fairness credit bidding, Clash Explorer scenes, instrument pressure heatmap, and baseline benchmarks.
- **[llm.cjs](llm.cjs)** — OpenRouter LLM bridge (`anthropic/claude-sonnet-5.5` with automatic model & offline fallback). Each LLM prompt receives **only** the active student's private memory.
- **[server.cjs](server.cjs)** — Zero-dependency Node.js backend serving the UI and privacy-isolated `/api/*` endpoints.
- **[index.html](index.html) / [style.css](style.css) / [app.js](app.js)** — Themeable 3-column **LabPal** interface featuring a 60fps Web Audio-reactive vibrating multi-ring orb and live voice waveform.

## Swapping in Real Chemistry Lab Profiles

Open the **Briefing** (`📄 Briefing` or `⚙️ Memory`) drawer in the app and expand **Swap in Real XMUM Lab Profiles (JSON)**, or update `demoProfiles()` in `agents.js`.

## Verification Suite

Run all three automated verification scripts:

```powershell
node check.cjs
node check-agents.cjs
node check-negotiation.cjs
```
