import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";
import {runInNewContext} from "node:vm";

const source = await readFile(new URL("../fieldsync/static/worker.js", import.meta.url), "utf8");
const origin = "http://127.0.0.1:8152";

function worker() {
  const listeners = new Map();
  const cached = new Map();
  let online = true;
  const cache = {
    addAll: async paths => {
      for (const path of paths) cached.set(path, new Response("cached " + path));
    },
    match: async path => cached.get(path)?.clone(),
    put: async (path, response) => { cached.set(path, response); },
  };
  runInNewContext(source, {
    URL, Response, Promise,
    self: {
      location: {origin}, addEventListener: (name, handler) => { listeners.set(name, handler); },
      skipWaiting: async () => {}, clients: {claim: async () => {}},
    },
    caches: {open: async () => cache},
    fetch: async request => {
      if (!online) throw new TypeError("Network is offline");
      return new Response("fresh " + new URL(request.url).pathname);
    },
  });
  return {
    async install() {
      let promise;
      listeners.get("install")({waitUntil: value => { promise = value; }});
      await promise;
    },
    request(url, method = "GET") {
      let promise;
      listeners.get("fetch")({request: new Request(url, {method}), respondWith: value => { promise = value; }});
      return promise;
    },
    disconnect() { online = false; },
  };
}

test("the app shell is served from its cache after losing the server", async () => {
  const scope = worker();
  await scope.install();
  scope.disconnect();
  for (const path of ["/", "/styles.css", "/core.mjs", "/app.mjs"]) {
    assert.equal(await (await scope.request(origin + path)).text(), "cached " + path);
  }
});

test("fresh assets refresh the shell cache and unrelated requests are ignored", async () => {
  const scope = worker();
  await scope.install();
  assert.equal(await (await scope.request(origin + "/app.mjs")).text(), "fresh /app.mjs");
  scope.disconnect();
  assert.equal(await (await scope.request(origin + "/app.mjs")).text(), "fresh /app.mjs");
  assert.equal(scope.request(origin + "/missing"), undefined);
  assert.equal(scope.request(origin + "/", "POST"), undefined);
  assert.equal(scope.request("https://example.com/"), undefined);
});
