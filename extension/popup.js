/** Popup controller. No inline script, no remote code, no eval. */

const tokenInput = document.getElementById("token");
const rememberInput = document.getElementById("remember");
const lensInput = document.getElementById("lens");
const sendButton = document.getElementById("send");
const status = document.getElementById("status");

function setStatus(message, kind) {
  status.textContent = message;
  status.className = kind ?? "";
}

async function restoreToken() {
  try {
    const stored = await chrome.storage.session.get("finderPairToken");
    if (typeof stored.finderPairToken === "string") {
      tokenInput.value = stored.finderPairToken;
    }
  } catch {
    // Session storage is best effort.
  }
}

sendButton.addEventListener("click", async () => {
  const token = tokenInput.value.trim();
  if (!token) {
    setStatus("Paste a pairing token first.", "error");
    tokenInput.focus();
    return;
  }
  sendButton.disabled = true;
  setStatus("Sending…");
  try {
    const result = await chrome.runtime.sendMessage({
      type: "finder:send",
      token,
      lens: lensInput.value,
      remember: rememberInput.checked,
    });
    if (result?.ok) {
      setStatus(result.boardId ? "Sent to the board." : "Sent (no board selected).", "ok");
      tokenInput.value = "";
    } else {
      setStatus(result?.error ?? "Send failed.", "error");
    }
  } catch (error) {
    setStatus(error instanceof Error ? error.message : "Send failed.", "error");
  } finally {
    sendButton.disabled = false;
  }
});

void restoreToken();
