import assert from "node:assert/strict";
import test from "node:test";

import {
  LEGAL_ACCEPTANCE_UNAVAILABLE_MESSAGE,
  runLegalAcceptanceCheck,
  writeLegalAcceptanceCache,
} from "./legalAcceptanceFlow.mjs";
import {
  fetchProjectApi,
  parseProjectApiJson,
  ProjectApiNetworkError,
} from "./projectApiResponse.mjs";

const versions = {
  termsVersion: "1.0",
  privacyPolicyVersion: "1.0",
};

function createStorage() {
  const entries = new Map();
  return {
    entries,
    setItem(key, value) {
      entries.set(key, value);
    },
  };
}

function createHandlers(events, storage) {
  return {
    onAccepted() {
      writeLegalAcceptanceCache(storage, " Client@Example.com ", versions);
      events.push("navigate");
    },
    onNotAccepted() {
      events.push("modal");
    },
    onUnavailable() {
      events.push("error", "retry");
    },
    onUnauthorized() {
      events.push("sign-out");
    },
  };
}

async function withFetch(fetchImplementation, callback) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = fetchImplementation;
  try {
    return await callback();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test("accepted agreement writes the cache and navigates", async () => {
  const events = [];
  const storage = createStorage();

  const result = await runLegalAcceptanceCheck(
    async () => true,
    createHandlers(events, storage),
  );

  assert.deepEqual(result, { status: "accepted" });
  assert.deepEqual(events, ["navigate"]);
  assert.deepEqual(
    JSON.parse(storage.entries.get("espasyo.legal-acceptance")),
    {
      email: "client@example.com",
      termsVersion: "1.0",
      privacyPolicyVersion: "1.0",
    },
  );
});

test("not accepted opens the agreement flow", async () => {
  const events = [];
  const storage = createStorage();

  const result = await runLegalAcceptanceCheck(
    async () => false,
    createHandlers(events, storage),
  );

  assert.deepEqual(result, { status: "required" });
  assert.deepEqual(events, ["modal"]);
  assert.equal(storage.entries.size, 0);
});

test("fetch failure shows retry without opening the modal or writing cache", async () => {
  const events = [];
  const storage = createStorage();

  const result = await withFetch(
    async () => {
      throw new TypeError("Failed to fetch");
    },
    () => runLegalAcceptanceCheck(
      async () => {
        const response = await fetchProjectApi("/api/client/legal-acceptance");
        return (await parseProjectApiJson(response)).accepted;
      },
      createHandlers(events, storage),
    ),
  );

  assert.deepEqual(result, { status: "unavailable" });
  assert.deepEqual(events, ["error", "retry"]);
  assert.equal(storage.entries.size, 0);
  assert.match(LEGAL_ACCEPTANCE_UNAVAILABLE_MESSAGE, /Check your connection and try again/);
  await assert.rejects(
    withFetch(
      async () => {
        throw new TypeError("Failed to fetch");
      },
      () => fetchProjectApi("/api/client/legal-acceptance"),
    ),
    ProjectApiNetworkError,
  );
});

test("retry after a failed check can accept and navigate", async () => {
  const events = [];
  const storage = createStorage();
  let attempts = 0;
  const handlers = createHandlers(events, storage);
  const verify = async () => {
    attempts += 1;
    if (attempts === 1) throw new TypeError("Failed to fetch");
    return true;
  };

  const firstResult = await runLegalAcceptanceCheck(verify, handlers);
  const retryResult = await runLegalAcceptanceCheck(verify, handlers);

  assert.deepEqual(firstResult, { status: "unavailable" });
  assert.deepEqual(retryResult, { status: "accepted" });
  assert.deepEqual(events, ["error", "retry", "navigate"]);
  assert.equal(attempts, 2);
  assert.equal(storage.entries.size, 1);
});

test("5xx responses are unavailable, not an unaccepted agreement", async () => {
  const events = [];
  const storage = createStorage();
  const result = await withFetch(
    async () => new Response(
      JSON.stringify({ success: false, message: "Service unavailable" }),
      { status: 503, headers: { "Content-Type": "application/json" } },
    ),
    () => runLegalAcceptanceCheck(
      async () => {
        const response = await fetchProjectApi("/api/client/legal-acceptance");
        return (await parseProjectApiJson(response)).accepted;
      },
      createHandlers(events, storage),
    ),
  );

  assert.deepEqual(result, { status: "unavailable" });
  assert.deepEqual(events, ["error", "retry"]);
  assert.equal(storage.entries.size, 0);
});

test("401 responses preserve the sign-out handling", async () => {
  const events = [];
  const storage = createStorage();
  const result = await runLegalAcceptanceCheck(
    async () => {
      throw Object.assign(new Error("Unauthenticated"), { status: 401 });
    },
    createHandlers(events, storage),
  );

  assert.deepEqual(result, { status: "unauthorized" });
  assert.deepEqual(events, ["sign-out"]);
  assert.equal(storage.entries.size, 0);
});
