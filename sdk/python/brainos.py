"""BrainOS integration SDK for Python (standard library only, Python >= 3.8).

Talks to the local integration API (/v1) with a scoped key from `brain token create <name>`::

    from brainos import BrainOS
    brain = BrainOS(key=os.environ["BRAINOS_KEY"])
    hits = brain.search("thumbnail cache")
    brain.remember({"type": "decision", "title": "Use SQLite for metadata"}, {"provider": "my-app", "origin": "user_provided"})

Every tool listed by ``brain.tools()`` can be called with ``brain.call(name, **args)``.
Writes are attributed to the key's agent and may be queued for review, depending on the key's write mode.
"""
import json
import os
import urllib.error
import urllib.request

__all__ = ["BrainOS", "BrainOSError"]


class BrainOSError(Exception):
    def __init__(self, status, code, message):
        super().__init__(message)
        self.status, self.code = status, code


class BrainOS:
    def __init__(self, key=None, url=None, timeout=60):
        self.key = key or os.environ.get("BRAINOS_KEY")
        if not self.key:
            raise ValueError("pass key= or set BRAINOS_KEY (create one with: brain token create <name>)")
        self.url = (url or os.environ.get("BRAINOS_API") or "http://127.0.0.1:7878").rstrip("/")
        self.timeout = timeout

    def _req(self, method, path, body=None):
        data = None if body is None else json.dumps(body).encode()
        headers = {"authorization": "Bearer " + self.key}
        if data is not None:
            headers["content-type"] = "application/json"
        req = urllib.request.Request(self.url + path, data=data, method=method, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as r:
                return json.loads(r.read() or b"{}")
        except urllib.error.HTTPError as e:
            try:
                j = json.loads(e.read() or b"{}")
            except ValueError:
                j = {}
            raise BrainOSError(e.code, j.get("error", "HTTP_ERROR"), j.get("message", "HTTP %d" % e.code)) from None

    def whoami(self):
        return self._req("GET", "/v1/whoami")

    def tools(self):
        return self._req("GET", "/v1/tools")["tools"]

    def call(self, tool, **args):
        return self._req("POST", "/v1/tools/" + tool, args)["result"]

    def search(self, query, **opts):
        return self.call("memory_search", query=query, **opts)

    def context(self, task, **opts):
        return self.call("memory_context", task=task, **opts)

    def get(self, ref):
        return self.call("memory_get", ref=ref)

    def remember(self, memory, attribution=None):
        return self.call("memory_create", attribution=attribution or {}, **memory)

    def propose(self, memory, reason="Proposed through the BrainOS SDK"):
        return self.call("memory_propose", reason=reason, **memory)

    def resume(self, project):
        return self.call("project_resume", project=project)
