---
name: jb-router
description: Entry point for JB-Router — AI gateway on Cloudflare Workers with OpenAI-compatible REST for chat, image, TTS, embeddings, web search, web fetch. Use when the user mentions JB-Router, JBROUTER_URL, or wants AI without writing provider boilerplate. This skill covers setup + indexes capability skills; fetch the relevant capability SKILL.md from the URLs below when needed.
---

# JB-Router

AI gateway on Cloudflare Workers exposing OpenAI-compatible REST. One key, many providers, auto-fallback.

## Setup

```bash
export JBROUTER_URL="__JB_ROUTER_URL__"      # this deployment
export JBROUTER_KEY="sk-..."                      # from Dashboard → Keys (only if requireApiKey=true)
```

All requests: `${JBROUTER_URL}/v1/...` with header `Authorization: Bearer ${JBROUTER_KEY}` (omit if auth disabled).

Verify: `curl $JBROUTER_URL/api/health` → `{"ok":true}`

## Discover models

```bash
curl $JBROUTER_URL/v1/models                  # chat/LLM (default)
curl $JBROUTER_URL/v1/models/image            # image-gen
curl $JBROUTER_URL/v1/models/tts              # text-to-speech
curl $JBROUTER_URL/v1/models/embedding        # embeddings
curl $JBROUTER_URL/v1/models/web              # web search + fetch (entries have `kind` field)
curl $JBROUTER_URL/v1/models/stt              # speech-to-text
curl $JBROUTER_URL/v1/models/image-to-text    # vision
```

Use `data[].id` as `model` field in requests. Combos appear with `owned_by:"combo"`.

Response shape:
```json
{ "object": "list", "data": [
  { "id": "openai/gpt-5", "object": "model", "owned_by": "openai", "created": 1735000000 },
  { "id": "tavily/search", "object": "model", "kind": "webSearch", "owned_by": "tavily", "created": 1735000000 }
]}
```

## Capability skills

When the user needs a specific capability, fetch that skill's `SKILL.md` from its raw URL:

| Capability | Raw URL |
|---|---|
| Chat / code-gen | __JB_ROUTER_URL__/skills/jb-router-chat/SKILL.md |
| Image generation | __JB_ROUTER_URL__/skills/jb-router-image/SKILL.md |
| Text-to-speech | __JB_ROUTER_URL__/skills/jb-router-tts/SKILL.md |
| Speech-to-text | __JB_ROUTER_URL__/skills/jb-router-stt/SKILL.md |
| Embeddings | __JB_ROUTER_URL__/skills/jb-router-embeddings/SKILL.md |
| Web search | __JB_ROUTER_URL__/skills/jb-router-web-search/SKILL.md |
| Web fetch (URL → markdown) | __JB_ROUTER_URL__/skills/jb-router-web-fetch/SKILL.md |

## Errors

- 401 → set/refresh `JBROUTER_KEY` (Dashboard → Keys)
- 400 `Invalid model format` → check `model` exists in `/v1/models/<kind>`
- 503 `All accounts unavailable` → wait `retry-after` or add another provider account
