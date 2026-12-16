# LabPal · Multi-Agent Scheduling Partner

LabPal helps a team schedule work on shared equipment. Each member describes tasks and availability to a personal assistant. The assistants compare time slots, resolve conflicts and show the resulting schedule.

## Quick Start

**[Open LabPal online](https://yyuwei66-sketch.github.io/LabPal/)** or open `index.html` locally in Edge or Chrome. Keep the project files together.

1. Start with one member and an empty schedule. Describe a task in English, including the equipment, duration and preferred time. Review the assistant's summary before confirming.
2. Choose **Add member**, enter an optional display name and select **Create agent**. Choose a personal agent to enter that member's requests.
3. Open **Team calendar** to see confirmed bookings. The member's schedule beside the chat includes their personal blocks. In **Negotiation**, inspect offers and responses for overlapping requests.

One browser tab can represent a team. Anyone using that workspace can switch between members. Use fictional names and requests for demonstrations. The online version does not sync workspaces across devices.

The browser keeps the workspace in memory until you refresh. The local server keeps its workspace until it restarts. To clear the workspace for all members, open **Memory & settings** and select **Reset workspace**.

## Choosing a time on `general-preview`

Give your agent the equipment, duration and day. Leave the start time open and select **Find times**, or ask “Show me three time options for the scanner for one hour on Tuesday.” For an existing booking, open the member’s schedule and select **Find other times**. You can also ask for earlier or later options.

Ask “Is the scanner free on Tuesday at 10 am for an hour?” to check team bookings and downtime without creating a draft. The agent checks up to one working day in half-hour steps. It shows up to three available times after checking personal availability, scheduled equipment use, downtime, prerequisites and deadlines. Suggestions stay private and leave the calendar open to other members.

Select a time by clicking it or saying “the second one”, “the earliest”, or the listed start time. A selection updates the draft. **Confirm & coordinate** checks the chosen slot again and submits the request to the team scheduler. Review the resulting time in the calendar. If the slot is taken, ask for new options. **Discard** leaves the calendar unchanged.

**Dictate** fills the message box for editing. In **Call** and **Gemini Live**, pause after a complete request or use **Send now**. The call waits on unfinished phrases such as “I need the scanner for…”. Selection by voice still requires on-screen confirmation.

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

## Preparing a private review on Render

[render.yaml](render.yaml) defines one Node web service on `general-preview` with automatic deploys off. Creating the service starts a deployment. Obtain approval before connecting the [Blueprint](https://render.com/docs/blueprint-spec) or calling a paid model.

1. Run the offline checks below. When ready for a review, run `node review-invite.cjs 120` in a private interactive terminal. It generates a random invitation valid for 120 minutes from creation. For a five-day review window, use `node review-invite.cjs 7200`. The maximum lifetime is seven days.
2. Configure `GEMINI_API_KEY`, `REVIEW_HASH` and `REVIEW_UNTIL` in Render. Use the generated hash and UTC expiry from the terminal. Keep the raw invitation private. For an existing service, update its environment manually. The gateway uses Render’s [RENDER_EXTERNAL_URL](https://render.com/docs/environment-variables) for the allowed HTTPS origin.
3. Once deployed, check `/healthz` for `{"ok":true}` and `/api/state` for `"reviewAvailable":true`. These checks make no model requests. Append the private `#review=…` suffix to the service’s root URL. Share that link only with the reviewers. Keep the suffix, keys and review link out of Git and screenshots.
4. In a fresh tab, verify that **Gemini · Review session** appears. The app removes the suffix from the address bar. Reopen the invitation after a refresh. Messages and equipment names may go to Google, and Live sends microphone audio. Use fictional data. Model usage is billed to the configured key.

The service keeps each workspace in its browser tab. Access expires for new requests at `REVIEW_UNTIL`. A previously issued Live token or active call can outlast the invitation. Each server process allows 80 interpretation requests and 12 Live token requests, with 15 requests per minute and three concurrent requests across both routes. Restarts reset these counters. Set provider quotas separately. Rotate the invitation hash or remove the server key after review.

Local API clients must send the current agent ID, proposal ID and a boolean `accept` to `/api/confirm`. Administrative actions that recalculate or replace schedules (outage, busy-period removal, profile import, renegotiation and reset) require `confirmed: true` after user approval.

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
node check-limits.cjs
node check-options.cjs
node check-live.cjs
node check-cloud.cjs
```

These checks run locally. The Live and review gateway checks simulate model responses. `tests/live-smoke.cjs` contacts Google and may incur charges. Run it only with approval.
