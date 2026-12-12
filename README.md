# LabPal · Multi-Agent Lab Scheduling Partner

**LabPal** pairs each university lab researcher with an isolated personal AI partner, while a deterministic **Agent-to-Agent Negotiation Protocol** resolves shared instrument clashes without exposing private chats or personal reasons.

## Quick Start

1. Ensure your OpenRouter key is stored in your user environment variable `OPENROUTER_API_KEY`.
2. Start the local server:
   ```powershell
   node server.cjs
   ```
3. Open **http://localhost:3000** in Edge or Chrome.
   *(You can also open `index.html` directly from disk in offline fallback mode.)*

## Architecture

- **[engine.js](engine.js)** — Hard chemistry lab constraint validator and half-hour slot scheduler across a two-week (10-weekday, 08:00–18:00) horizon.
- **[agents.js](agents.js)** — Unified `AuraAgent` class instantiated once per student (**Aisha Rahman**, **Chen Wei Jie**, **Nurul Huda**). Enforces the **Human ↔ Agent Partner Protocol** (`Idle` → `Listening` → `Thinking` → `ReadBack` → `Negotiating`), private cost scoring, and the privacy filter (`sharePacket`).
- **[negotiate.js](negotiate.js)** — **Agent ↔ Agent Protocol Referee** with strict no-free-text envelope validation, multi-round fairness credit bidding, Clash Explorer scenes, instrument pressure heatmap, and baseline benchmarks.
- **[llm.cjs](llm.cjs)** — OpenRouter LLM bridge (`anthropic/claude-sonnet-5.5` with automatic model & offline fallback). Each LLM prompt receives **only** the active student's private memory.
- **[server.cjs](server.cjs)** — Zero-dependency Node.js backend serving the UI and privacy-isolated `/api/*` endpoints.
- **[index.html](index.html) / [style.css](style.css) / [app.js](app.js)** — Pure-black dark-glass 3-column **LabPal** interface featuring a 60fps Web Audio-reactive vibrating multi-ring orb and live voice waveform.

## Swapping in Real Chemistry Lab Profiles

Open the **Briefing** (`📄 Briefing` or `⚙️ Memory`) drawer in the app and expand **Swap in Real XMUM Lab Profiles (JSON)**, or update `demoProfiles()` in `agents.js`.

## Verification Suite

Run all three automated verification scripts:

```powershell
node check.cjs
node check-agents.cjs
node check-negotiation.cjs
```
