# LabPal

**Finalist · XMUM AI Agent Innovation Competition 2026**  
Xiamen University Malaysia

Three researchers need the same instrument at 9 AM. Each run takes an hour, and one researcher must finish by 10. Who goes first?

LabPal gives each researcher a scheduling agent. The agents compare deadlines and available times, then propose a plan for the team. Researchers review their requests before confirming them. Private notes stay out of the negotiation.

**[Try the browser demo](https://yyuwei66-sketch.github.io/LabPal/src/index.html)** · No sign-in or API key required.

Select **Launch demo** → **Add third request** → **Confirm & coordinate**. Watch how Maya gets the only hour she can use while Alex and Sophia still meet their deadlines. The demo simulates all three researchers in one browser tab.

## Competition showcase

| Material | What it covers |
| --- | --- |
| [Opening film](https://raw.githubusercontent.com/yyuwei66-sketch/LabPal/main/media/LabPal-Opening.mp4) · 18 seconds | Three students compete for one 3D printer. |
| [Project demo](https://raw.githubusercontent.com/yyuwei66-sketch/LabPal/main/media/LabPal-Demo.mp4) · 80 seconds | A voice request becomes a shared schedule for a lab instrument. |
| [Final presentation](https://raw.githubusercontent.com/yyuwei66-sketch/LabPal/main/media/LabPal-Finals.pptx) · 15 slides | The negotiation process, a printer outage, and prototype testing. |

The original Railway service shown in the slides is offline. The browser demo runs locally on your device.

## Source and tests

The [source code](src/) includes the [personal agents](src/agents.js), [scheduling engine](src/engine.js), and [negotiation logic](src/negotiate.js). Open `src/index.html` directly, or run `npm start` with Node.js 22 or later and visit [localhost:3000](http://localhost:3000).

Run `npm test` for the [offline tests](tests/). With Playwright and Microsoft Edge installed, `npm run test:ui` checks the desktop and mobile layouts and the three-person scheduling flow.

Optional Gemini Live calls require microphone access and your own Gemini API key. For local server use, set `GEMINI_API_KEY` in your environment. Provider charges may apply.
