#!/usr/bin/env node
/**
 * Minimal OpenAI-compatible upstream used by the integration tests.
 * Supports: GET /v1/models, POST /v1/chat/completions (stream + JSON),
 * POST /v1/embeddings. Requires `Authorization: Bearer mock-upstream-key`.
 * Special models: "fail-500" → HTTP 500, "fail-429" → HTTP 429.
 */
import http from "node:http";

const PORT = Number(process.env.MOCK_PORT || 9099);
const KEY = "mock-upstream-key";
export const requests = [];

function json(res, status, body) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

const server = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    const url = new URL(req.url, `http://localhost:${PORT}`);
    if (url.pathname === "/__requests") return json(res, 200, requests);
    if (req.headers.authorization !== `Bearer ${KEY}`) {
      return json(res, 401, { error: { message: "Incorrect API key provided", type: "invalid_request_error" } });
    }
    let body = {};
    try {
      body = raw ? JSON.parse(raw) : {};
    } catch {
      return json(res, 400, { error: { message: "bad json" } });
    }
    requests.push({ method: req.method, path: url.pathname, model: body.model, stream: !!body.stream });
    if (requests.length > 200) requests.shift();

    if (req.method === "GET" && url.pathname === "/v1/models") {
      return json(res, 200, { object: "list", data: [{ id: "mock-gpt", object: "model" }, { id: "mock-mini", object: "model" }] });
    }
    if (req.method === "POST" && url.pathname === "/v1/embeddings") {
      const inputs = Array.isArray(body.input) ? body.input : [body.input];
      return json(res, 200, {
        object: "list",
        model: body.model,
        data: inputs.map((_, index) => ({ object: "embedding", index, embedding: [0.1, 0.2, 0.3] })),
        usage: { prompt_tokens: 3, total_tokens: 3 },
      });
    }
    if (req.method === "POST" && url.pathname === "/v1/chat/completions") {
      if (body.model === "fail-500") return json(res, 500, { error: { message: "mock upstream exploded" } });
      if (body.model === "fail-429") return json(res, 429, { error: { message: "rate limited" } });
      const last = [...(body.messages || [])].reverse().find((m) => m.role === "user");
      const text = typeof last?.content === "string" ? last.content : JSON.stringify(last?.content ?? "");
      const reply = `MOCK[${body.model}]: ${text}`;
      const usage = { prompt_tokens: 7, completion_tokens: 5, total_tokens: 12 };
      const id = "chatcmpl-mock-" + Date.now();
      if (!body.stream) {
        return json(res, 200, {
          id,
          object: "chat.completion",
          created: Math.floor(Date.now() / 1000),
          model: body.model,
          choices: [{ index: 0, message: { role: "assistant", content: reply }, finish_reason: "stop" }],
          usage,
        });
      }
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
      const base = { id, object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: body.model };
      const parts = reply.match(/.{1,6}/gs) || [reply];
      res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: "" }, finish_reason: null }] })}\n\n`);
      let i = 0;
      const timer = setInterval(() => {
        if (i < parts.length) {
          res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: { content: parts[i++] }, finish_reason: null }] })}\n\n`);
          return;
        }
        clearInterval(timer);
        res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage })}\n\n`);
        res.write("data: [DONE]\n\n");
        res.end();
      }, 15);
      return;
    }
    json(res, 404, { error: { message: `mock: no route ${req.method} ${url.pathname}` } });
  });
});

server.listen(PORT, "127.0.0.1", () => console.log(`[mock-openai] listening on http://127.0.0.1:${PORT}`));
