#!/usr/bin/env python3
"""
OpenAI-compatible -> Ollama native chat proxy.

Why: qwen3 is a thinking model. Ollama's /v1/chat/completions endpoint ignores
`think:false` (and /no_think tags), so every request runs the full reasoning
pass -- ~220s on this machine, which blows the app's 120s read timeout. The
native /api/chat endpoint honours `think:false` and returns in ~90s with clean
YAML. This proxy bridges the protocol gap; no Java changes needed.

Run (host):  python docker/ollama-proxy.py
Listen:      127.0.0.1:9999  ->  /v1/chat/completions
Upstream:    http://127.0.0.1:11434/api/chat
"""
import json
import time
import urllib.request
import urllib.error
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

UPSTREAM = "http://127.0.0.1:11434/api/chat"
LISTEN = ("127.0.0.1", 9999)
DEFAULT_MODEL = "qwen3:8b"
THINK = False  # the whole point of this proxy


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        print("[%s] " % self.log_date_time_string() + fmt % args, flush=True)

    def _json(self, status, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path.rstrip("/") in ("/v1/models", "/models"):
            self._json(200, {"object": "list", "data": [
                {"id": DEFAULT_MODEL, "object": "model", "owned_by": "ollama"}
            ]})
        else:
            self._json(200, {"status": "ok", "upstream": UPSTREAM, "think": THINK})

    def do_POST(self):
        if not self.path.startswith("/v1/chat/completions"):
            self._json(404, {"error": {"message": "not found: " + self.path}})
            return
        try:
            length = int(self.headers.get("Content-Length", 0))
            te = self.headers.get("Transfer-Encoding", "")
            self.log_message("HEADERS Content-Length=%s Transfer-Encoding=%s Accept-Encoding=%s",
                             length, te, self.headers.get("Accept-Encoding", ""))
            raw = self.rfile.read(length) if length else b""
            if te and "chunked" in te.lower():
                # JDK HttpClient may use chunked transfer; decode it manually.
                chunks = []
                while True:
                    line = self.rfile.readline().strip()
                    size = int(line.split(b";")[0], 16)
                    if size == 0:
                        self.rfile.readline()  # trailing CRLF
                        break
                    chunks.append(self.rfile.read(size))
                    self.rfile.readline()  # CRLF after chunk
                raw = b"".join(chunks)
            req = json.loads(raw or b"{}")
        except Exception as e:
            self._json(400, {"error": {"message": "invalid JSON: %s" % e}})
            return

        model = req.get("model") or DEFAULT_MODEL
        self.log_message("IN model=%s body=%s", model,
                         json.dumps(req, ensure_ascii=False)[:600])
        messages = req.get("messages", [])
        # OpenAI may send content as a list of {type,text} parts; flatten it.
        flat = []
        for m in messages:
            c = m.get("content")
            if isinstance(c, list):
                c = "".join(p.get("text", "") for p in c if isinstance(p, dict))
            flat.append({"role": m.get("role", "user"), "content": c or ""})

        payload = {"model": model, "messages": flat, "stream": False, "think": THINK}
        t0 = time.time()
        try:
            data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            upstream = urllib.request.Request(
                UPSTREAM, data=data, headers={"Content-Type": "application/json"})
            with urllib.request.urlopen(upstream, timeout=600) as r:
                out = json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            detail = e.read().decode("utf-8", "replace")
            self.log_message("upstream HTTP %d: %s", e.code, detail[:300])
            self._json(e.code, {"error": {"message": "ollama HTTP %d: %s" % (e.code, detail)}})
            return
        except Exception as e:
            self.log_message("upstream error: %s", e)
            self._json(502, {"error": {"message": "ollama unreachable: %s" % e}})
            return

        elapsed = time.time() - t0
        content = (out.get("message") or {}).get("content") or ""
        reasoning = (out.get("message") or {}).get("reasoning")
        self.log_message("%s %.1fs eval=%s content=%dchars reasoning=%s",
                         model, elapsed, out.get("eval_count"), len(content),
                         "yes" if reasoning else "no")

        # OpenAI chat-completion response shape
        self._json(200, {
            "id": "chatcmpl-ollama-%d" % int(t0 * 1000),
            "object": "chat.completion",
            "created": int(t0),
            "model": model,
            "choices": [{
                "index": 0,
                "message": {"role": "assistant", "content": content},
                "finish_reason": "stop",
            }],
            "usage": {
                "prompt_tokens": out.get("prompt_eval_count", 0),
                "completion_tokens": out.get("eval_count", 0),
                "total_tokens": out.get("prompt_eval_count", 0) + out.get("eval_count", 0),
            },
        })


if __name__ == "__main__":
    print("OpenAI-compatible proxy -> %s (think=%s)" % (UPSTREAM, THINK), flush=True)
    print("Listening on http://%s:%d/v1" % LISTEN, flush=True)
    ThreadingHTTPServer(LISTEN, Handler).serve_forever()
