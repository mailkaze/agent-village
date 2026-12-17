# Agent Village

A tiny always-on-top desktop window that shows every Claude Code session running on this machine as a pixel-art villager on a floating isometric island. Each subagent stands next to the session that launched it, connected by a dotted line.

Hover any character to see what it is doing: current tool, task, last message, recent actions and model.

<img src="docs/screenshot.png" alt="Agent Village in demo mode: four sessions on floating islands, with their subagents" width="346">

## Run

```bash
npm install
npm start        # real sessions
npm run demo     # fake sessions, to preview every state
npm test         # unit tests for the transcript reader
npm run package  # builds dist/Agent Village-darwin-arm64/Agent Village.app (ad-hoc signed)
npm run package:win  # builds dist/Agent Village-win32-x64/ and a zip of it for Windows
```

After packaging, copy the app wherever you like, e.g. `ditto "dist/Agent Village-darwin-arm64/Agent Village.app" ~/Desktop/"Agent Village.app"`. Rebuild and copy again after changing the code.

For Windows, copy `dist/Agent Village-win32-x64.zip` to the PC, unzip it and run `Agent Village.exe`. The exe is unsigned, so the first launch shows a SmartScreen warning: choose "More info" → "Run anyway".

## How it works

It reads the transcripts Claude Code already writes, so nothing needs to be configured:

- Sessions: `~/.claude/projects/<project>/<sessionId>.jsonl`
- Subagents: `~/.claude/projects/<project>/<sessionId>/subagents/agent-<id>.jsonl` (+ `.meta.json`)

Only the tail of each file is read, every 1.5 s, and unchanged files are cached.

| State | Look | Meaning |
| --- | --- | --- |
| Working | yellow, arms moving, sparkles | thinking or running a tool |
| Supervising | lavender | waiting for its subagents |
| Needs attention? | orange `!`, jumping | a tool has been pending for 20 s+ (often an approval prompt) |
| Waiting for you | blue `?` | the turn finished, your reply is expected |
| Done | green ✓, sitting | subagent finished (shown for 15 min) |
| Error | red `x` | the last response was an API error |
| Idle | grey, lying down, `z` | no activity for 15 min |

Sessions without activity for an hour disappear.

## Ambient details

- The sky follows your local time: dawn, day with clouds and birds, dusk, and night with moon, stars and shooting stars.
- Each island gets a random biome (grass, snow, desert or autumn), whatever its project, drawn again every time the app opens; islands of the same project stand together, joined by a rope bridge.
- Islands grow with the session: more flowers, then trees as tools are used, and a little house for long sessions.
- Characters hold a tool for what they are doing: hammer (edit), magnifier (read/search), laptop (Bash), globe (web).
- A finished subagent walks to its lead with a scroll, hands it over and sits down.
- Hats: Explore subagents wear a safari hat, Plan a wizard hat, reviewers wear glasses; leads wear a crown.
- A rain cloud hangs over a session with an error; a rainbow appears when all its subagents are done.
- New sessions descend from the sky; finished ones float away.

Preview any time of day with `npx electron . --demo --hour=21`.

## Window

- Drag it by the title bar; size and position are remembered.
- The pin button toggles always-on-top (yellow = on).
- If there are more islands than fit, drag the scene to pan.

## Limitations

"Needs attention?" is a guess: the transcript does not say whether a tool is waiting for approval or simply slow (a long test run looks the same).
