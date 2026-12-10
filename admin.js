const loginForm = document.getElementById("admin-login-form");
const passwordForm = document.getElementById("admin-password-form");
const message = document.getElementById("admin-message");

function showMessage(text, isError = false) {
  message.textContent = text;
  message.classList.toggle("error", isError);
  message.hidden = !text;
}

function requirePasswordChange() {
  loginForm.hidden = true;
  passwordForm.hidden = false;
  document.getElementById("admin-title").textContent = "Change admin password";
  document.getElementById("admin-description").textContent = "Choose a new password to secure the election office.";
  document.getElementById("new-admin-password").focus();
}

async function post(path, body) {
  const response = await fetch(path, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  let data = {};
  if (response.status !== 204) {
    try { data = await response.json(); } catch { data = {}; }
  }
  if (!response.ok) throw new Error(data.error || "The request could not be completed.");
  return data;
}

function setBusy(form, busy, label) {
  const button = form.querySelector('button[type="submit"]');
  if (!button.dataset.defaultLabel) button.dataset.defaultLabel = button.textContent;
  button.disabled = busy;
  button.textContent = busy ? label : button.dataset.defaultLabel;
}

loginForm.addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget;
  setBusy(form, true, "Signing in…");
  showMessage("");
  try {
    const data = await post("/api/admin/login", Object.fromEntries(new FormData(form)));
    if (data.mustChangePassword) {
      requirePasswordChange();
      return;
    }
    window.location.assign("/");
  } catch (error) {
    showMessage(error.message, true);
  } finally {
    setBusy(form, false);
  }
});

passwordForm.addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget;
  setBusy(form, true, "Saving…");
  showMessage("");
  try {
    const values = Object.fromEntries(new FormData(form));
    if (values.password !== values.confirmation) throw new Error("The passwords do not match.");
    await post("/api/admin/change-password", values);
    window.location.assign("/");
  } catch (error) {
    showMessage(error.message, true);
  } finally {
    setBusy(form, false);
  }
});

document.addEventListener("click", event => {
  const toggle = event.target.closest("[data-toggle-password]");
  if (!toggle) return;
  const input = document.getElementById(toggle.dataset.togglePassword);
  if (!input) return;
  const hidden = input.type === "password";
  input.type = hidden ? "text" : "password";
  toggle.textContent = hidden ? "Hide" : "Show";
  toggle.setAttribute("aria-label", hidden ? "Hide password" : "Show password");
});

async function restoreAdminSession() {
  try {
    const response = await fetch("/api/admin/session", { credentials: "same-origin" });
    if (response.status === 204) return;
    if (!response.ok) throw new Error("Admin session could not be checked.");
    const session = await response.json();
    if (session.mustChangePassword || new URLSearchParams(location.search).has("change")) {
      requirePasswordChange();
    } else {
      window.location.replace("/");
    }
  } catch (error) {
    showMessage(error.message, true);
  }
}

restoreAdminSession();
