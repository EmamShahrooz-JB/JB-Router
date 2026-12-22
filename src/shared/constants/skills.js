// Agent Skills metadata — single source of truth for /dashboard/skills page.
// Each skill is a Markdown file served by this deployment itself
// (public/skills/<id>/SKILL.md → GET /skills/<id>/SKILL.md). The Worker fills
// in the deployment URL when it serves the file, so the link a user copies
// always points at their own router.

const SOURCE_REPO = "EmamShahrooz-JB/JB-Router";
const SOURCE_BRANCH = "main";

export const SKILLS_REPO_URL = `https://github.com/${SOURCE_REPO}`;
export const SKILLS_SOURCE_TREE_URL = `${SKILLS_REPO_URL}/tree/${SOURCE_BRANCH}/public/skills`;

export const SKILLS = [
  {
    id: "jb-router",
    name: "JB-Router (Entry)",
    description: "Setup + index of all capabilities. Start here — covers base URL, auth, model discovery, and links to every capability skill.",
    endpoint: null,
    icon: "hub",
    isEntry: true,
  },
  {
    id: "jb-router-chat",
    name: "Chat",
    description: "Chat / code-gen via OpenAI or Anthropic format with streaming.",
    endpoint: "/v1/chat/completions",
    icon: "chat",
  },
  {
    id: "jb-router-image",
    name: "Image Generation",
    description: "Text-to-image via DALL-E, Imagen, FLUX, MiniMax, SDWebUI…",
    endpoint: "/v1/images/generations",
    icon: "image",
  },
  {
    id: "jb-router-tts",
    name: "Text-to-Speech",
    description: "OpenAI / ElevenLabs / Edge / Google / Deepgram voices.",
    endpoint: "/v1/audio/speech",
    icon: "record_voice_over",
  },
  {
    id: "jb-router-stt",
    name: "Speech-to-Text",
    description: "Transcribe audio via OpenAI Whisper, Groq, Gemini, Deepgram, AssemblyAI…",
    endpoint: "/v1/audio/transcriptions",
    icon: "mic",
  },
  {
    id: "jb-router-embeddings",
    name: "Embeddings",
    description: "Vectors for RAG / semantic search via OpenAI, Gemini, Mistral…",
    endpoint: "/v1/embeddings",
    icon: "scatter_plot",
  },
  {
    id: "jb-router-web-search",
    name: "Web Search",
    description: "Web and X search via Tavily / Exa / Brave / Serper / SearXNG / Google PSE / You.com / Xquik.",
    endpoint: "/v1/search",
    icon: "search",
  },
  {
    id: "jb-router-web-fetch",
    name: "Web Fetch",
    description: "URL → markdown / text / HTML via Firecrawl, Jina, Tavily, Exa.",
    endpoint: "/v1/web/fetch",
    icon: "language",
  },
];

function currentOrigin() {
  return typeof window !== "undefined" && window.location?.origin ? window.location.origin : "";
}

/** Link the user pastes to an AI agent. Served by this deployment. */
export function getSkillRawUrl(id, origin = currentOrigin()) {
  return `${origin}/skills/${id}/SKILL.md`;
}

/** Human-readable source of the skill. */
export function getSkillBlobUrl(id) {
  return `${SKILLS_REPO_URL}/blob/${SOURCE_BRANCH}/public/skills/${id}/SKILL.md`;
}
