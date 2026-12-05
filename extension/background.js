/**
 * Finder MV3 service worker.
 *
 * Security properties:
 * - No remote code, no eval, no content scripts, no web_accessible_resources.
 * - Only the extension's own popup may send messages (sender.id check).
 * - The host permission is limited to the Finder origin; the API origin below
 *   must match manifest.json `host_permissions`.
 * - The pair token lives in chrome.storage.session (cleared on browser exit)
 *   and is deleted after a successful send. Tokens are single use server-side.
 */

const FINDER_ORIGIN = "http://localhost:3000";
const TOKEN_KEY = "finderPairToken";

function isFinderOrigin(url) {
  try {
    return new URL(url).origin === FINDER_ORIGIN;
  } catch {
    return false;
  }
}

function validHttpUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

async function readToken() {
  const stored = await chrome.storage.session.get(TOKEN_KEY);
  return typeof stored[TOKEN_KEY] === "string" ? stored[TOKEN_KEY] : "";
}

async function sendItem({ token, url, title, lens, trustScore }) {
  if (typeof token !== "string" || !/^fx_[A-Za-z0-9_-]{20,}$/.test(token)) {
    return { ok: false, error: "Paste a valid Finder pairing token." };
  }
  if (!validHttpUrl(url)) {
    return { ok: false, error: "This tab does not have an http(s) URL." };
  }
  if (typeof title !== "string" || !title.trim()) {
    return { ok: false, error: "This tab has no title to send." };
  }
  const payload = {
    url: url.slice(0, 2000),
    title: title.trim().slice(0, 300),
    lens: typeof lens === "string" ? lens.slice(0, 20) : "info",
  };
  if (Number.isFinite(trustScore)) payload.trustScore = Math.max(0, Math.min(100, trustScore));

  const response = await fetch(`${FINDER_ORIGIN}/api/extension/items`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    return { ok: false, error: body?.error?.message ?? `Finder rejected the item (HTTP ${response.status}).` };
  }
  await chrome.storage.session.remove(TOKEN_KEY);
  return { ok: true, boardId: body.boardId ?? null, nodeId: body.nodeId ?? null };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // Only our own popup may call this worker. Content scripts do not exist here,
  // and web pages cannot reach runtime.sendMessage without an extension id.
  if (sender.id !== chrome.runtime.id) {
    sendResponse({ ok: false, error: "Rejected sender." });
    return false;
  }
  if (!message || message.type !== "finder:send") {
    sendResponse({ ok: false, error: "Unknown message." });
    return false;
  }

  (async () => {
    try {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      const tab = tabs[0];
      if (!tab || typeof tab.url !== "string") {
        sendResponse({ ok: false, error: "No active tab." });
        return;
      }
      if (isFinderOrigin(tab.url)) {
        sendResponse({ ok: false, error: "This is Finder itself. Open the page you want to send." });
        return;
      }
      const token = message.token || (await readToken());
      if (message.remember === true && typeof message.token === "string") {
        await chrome.storage.session.set({ [TOKEN_KEY]: message.token });
      }
      const result = await sendItem({
        token,
        url: tab.url,
        title: tab.title ?? "",
        lens: message.lens,
        trustScore: message.trustScore,
      });
      sendResponse(result);
    } catch (error) {
      sendResponse({ ok: false, error: error instanceof Error ? error.message : "Send failed." });
    }
  })();

  // Keep the message channel open for the async response.
  return true;
});
