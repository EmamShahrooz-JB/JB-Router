# JB-Router — Agent Skills

Drop-in skills for any AI agent (Claude, Cursor, ChatGPT, custom SDK). Just **copy a link** below and paste it to your AI — it will fetch the skill and use JB-Router for you.

> Tip: start with the **jb-router** entry skill — it covers setup and links to all capability skills.

## Skills

| Capability | Copy link below and paste to your AI |
|---|---|
| **Entry / Setup** (start here) | __JB_ROUTER_URL__/skills/jb-router/SKILL.md |
| Chat / code-gen | __JB_ROUTER_URL__/skills/jb-router-chat/SKILL.md |
| Image generation | __JB_ROUTER_URL__/skills/jb-router-image/SKILL.md |
| Video generation (xAI Grok Imagine) | __JB_ROUTER_URL__/skills/jb-router-video/SKILL.md |
| Text-to-speech | __JB_ROUTER_URL__/skills/jb-router-tts/SKILL.md |
| Speech-to-text | __JB_ROUTER_URL__/skills/jb-router-stt/SKILL.md |
| Embeddings | __JB_ROUTER_URL__/skills/jb-router-embeddings/SKILL.md |
| Web search | __JB_ROUTER_URL__/skills/jb-router-web-search/SKILL.md |
| Web fetch (URL → markdown) | __JB_ROUTER_URL__/skills/jb-router-web-fetch/SKILL.md |

## How to use

Paste to your AI (Claude, Cursor, ChatGPT, …):

```
Read this skill and use it: __JB_ROUTER_URL__/skills/jb-router/SKILL.md
```

Then ask normally — *"generate an image of a cat"*, *"transcribe this URL"*, etc.

## Configure your shell once

```bash
export JBROUTER_URL="__JB_ROUTER_URL__"   # this deployment
export JBROUTER_KEY="sk-..."                   # from Dashboard → Keys (only if requireApiKey=true)
```

Verify: `curl $JBROUTER_URL/api/health` → `{"ok":true}`.

## Links

- Source: https://github.com/EmamShahrooz-JB/JB-Router
- Dashboard: https://github.com/EmamShahrooz-JB/JB-Router
