# LabPal · Multi-Agent Scheduling Partner

LabPal helps a team schedule work on shared equipment. Each member describes tasks and availability to a personal assistant. The assistants compare time slots, resolve conflicts and show the resulting schedule.

## Quick Start

**[Open LabPal online](https://yyuwei66-sketch.github.io/LabPal/)** or open `index.html` locally in Edge or Chrome. Keep the project files together.

1. Start with one member and an empty schedule. Describe a task in English, including the equipment, duration and preferred time. Review the assistant's summary before confirming.
2. Select **+ Member** to add a teammate. Switch between members to enter their requests.
3. Open **Negotiation** to review conflicts and **Calendar** to check the schedule.

To explore a worked example, select **Load Demo Preset** in an empty workspace. It loads three researchers with competing bookings. **Start Empty** clears the current workspace. The browser demo stores workspace data in memory, so refreshing starts a new workspace.

For a custom dataset, open **Memory → Import Custom Workspace Scenario (JSON)** and edit the example profiles.

## Appearance

Choose **Appearance** in the top bar. Select **System**, **Light** or **Dark**, then choose a font and accent. **Match member** follows the active member's color. Changes apply immediately. The browser remembers appearance preferences when local storage is available.

## Browser and server modes

GitHub Pages runs the scheduler and rule-based assistant in your browser without an API key. If you enter an OpenRouter key in **Memory**, the browser keeps it in session storage and sends model requests directly to OpenRouter. Charges apply to the key you provide.

For server-side OpenRouter requests, set `OPENROUTER_API_KEY` in your environment. With Node.js installed, run the following command in the project folder.

```powershell
node server.cjs
```

Keep the terminal open and visit `http://localhost:3000` on that computer.

## Architecture

- [agents.js](agents.js) manages member profiles, private notes and the scheduling details each assistant shares.
- [engine.js](engine.js) checks time slots, equipment availability and task constraints.
- [negotiate.js](negotiate.js) coordinates competing requests and records how conflicts were resolved.
- [app.js](app.js) controls the views and browser workspace. [appearance.js](appearance.js) applies display preferences.
- [server.cjs](server.cjs) serves the local app and calls [llm.cjs](llm.cjs) for model and speech requests.

## Verification

```powershell
node check.cjs
node check-agents.cjs
node check-negotiation.cjs
```
