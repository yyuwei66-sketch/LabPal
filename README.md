# LabPal · Multi-Agent Scheduling Partner

LabPal helps a team schedule work on shared equipment. Each member describes tasks and availability to a personal assistant. The assistants compare time slots, resolve conflicts and show the resulting schedule.

## Quick Start

**[Open LabPal online](https://yyuwei66-sketch.github.io/LabPal/)** or open `index.html` locally in Edge or Chrome. Keep the project files together.

1. Start with one member and an empty schedule. Describe a task in English, including the equipment, duration and preferred time. Review the assistant's summary before confirming.
2. Choose **Add member**, enter an optional display name and select **Create agent**. Choose a personal agent to enter that member's requests.
3. Open **Team calendar** to see confirmed bookings. The member's schedule beside the chat includes their personal blocks. In **Negotiation**, inspect offers and responses for overlapping requests.

One browser tab can represent a team. Anyone using that workspace can switch between members. Use fictional names and requests for demonstrations. The online version does not sync workspaces across devices.

The browser keeps the workspace in memory until you refresh. The local server keeps its workspace until it restarts. To clear the workspace for all members, open **Memory & settings** and select **Reset workspace**.

## Appearance

Choose **Appearance** in the sidebar. Select **System**, **Light** or **Dark**, then choose a font and accent. **Match member** follows the active member's color. Changes apply immediately. The browser remembers appearance preferences when local storage is available.

## Browser and server modes

GitHub Pages runs the scheduler and rule-based assistant in your browser without an API key. If you enter an OpenRouter key in **Memory & settings**, the browser keeps it in session storage and sends model requests directly to OpenRouter. Charges apply to the key you provide.

**Gemini Live** on GitHub Pages requires your own Gemini key and microphone access. It uses the key to request a temporary token from Google for the call. Usage may be billed. For local calls, the server can read `GEMINI_API_KEY` from the environment. Keep keys out of the repository.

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
node check-bookings.cjs
node check-intake.cjs
node check-voice.cjs
node check-live-key.cjs
```
