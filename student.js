const authView = document.getElementById("auth-view");
const authMessage = document.getElementById("auth-message");
const studentHome = document.getElementById("student-home");
const passwordPanel = document.getElementById("student-password-panel");
const passwordMessage = document.getElementById("student-password-message");
const homeMessage = document.getElementById("home-message");
const modalRoot = document.getElementById("student-modal-root");
const voluntaryPasswordForm = document.getElementById("student-voluntary-password-form");

let lastElectionSnapshot = "";
let currentElectionData = null;

function setMessage(message, isError = false, target = authMessage) {
  target.textContent = message;
  target.classList.toggle("error", isError);
  target.hidden = !message;
}

function showLogin() {
  lastElectionSnapshot = "";
  currentElectionData = null;
  authView.hidden = false;
  passwordPanel.hidden = true;
  studentHome.hidden = true;
  voluntaryPasswordForm.hidden = true;
  setMessage("");
  setMessage("", false, homeMessage);
  document.getElementById("login-id").focus();
}

function showPasswordChange() {
  authView.hidden = true;
  passwordPanel.hidden = false;
  studentHome.hidden = true;
  setMessage("");
  setMessage("", false, passwordMessage);
  document.getElementById("new-student-password").focus();
}

async function readJson(response) {
  if (response.status === 204) return {};
  try {
    return await response.json();
  } catch {
    return {};
  }
}

async function request(path, body) {
  const response = await fetch(path, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  const data = await readJson(response);
  if (!response.ok) throw new Error(data.error || "The request could not be completed.");
  return data;
}

function setBusy(form, busy, label) {
  const button = form.querySelector('button[type="submit"]');
  if (!button) return;
  if (!button.dataset.defaultLabel) button.dataset.defaultLabel = button.textContent;
  button.disabled = busy;
  button.textContent = busy ? label : button.dataset.defaultLabel;
}

function escapeHtml(value = "") {
  return String(value).replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
}

function showStudent(student) {
  if (student.mustChangePassword) {
    showPasswordChange();
    return;
  }
  authView.hidden = true;
  passwordPanel.hidden = true;
  studentHome.hidden = false;
  document.getElementById("welcome-name").textContent = `Welcome, ${student.name.split(/\s+/)[0]}`;
  document.getElementById("welcome-id").textContent = student.id;
  document.getElementById("welcome-email").textContent = student.email;
  document.getElementById("welcome-school").textContent = student.faculty && student.year
    ? `${student.faculty} · ${student.year}`
    : "Rongo University";
  loadElection(true);
}

function renderResults(election) {
  const section = document.getElementById("student-results-section");
  const meta = document.getElementById("student-results-meta");
  const root = document.getElementById("student-results");
  if (!election.resultsAnnounced || !election.results) {
    section.hidden = true;
    root.innerHTML = "";
    return;
  }
  section.hidden = false;
  const { totalBallots, registeredVoters, turnoutPercent, positions } = election.results;
  meta.textContent = `${totalBallots} of ${registeredVoters} voters participated (${turnoutPercent}% turnout)${election.announcedAt ? ` · Announced ${election.announcedAt}` : ""}`;
  root.innerHTML = positions.map(pos => {
    const max = pos.candidates.length ? Math.max(...pos.candidates.map(c => c.votes)) : 0;
    const tied = pos.candidates.filter(c => c.votes === max && max > 0).length > 1;
    return `<div class="student-result-group"><h3>${escapeHtml(pos.position)}</h3>${pos.candidates.map(c => {
      const isWinner = c.votes === max && max > 0 && !tied;
      return `<div class="result-candidate"><div class="result-name"><strong>${escapeHtml(c.name)}${isWinner ? ' <span class="winner-label">· WINNER</span>' : tied && c.votes === max && max > 0 ? ' <span class="winner-label">· TIE</span>' : ""}</strong><span>${c.votes} · ${c.percent}%</span></div><div class="result-track"><span style="width:${c.percent}%"></span></div></div>`;
    }).join("")}</div>`;
  }).join("");
}

function renderElection(election) {
  currentElectionData = election;
  const status = document.getElementById("election-status");
  const description = document.getElementById("election-description");
  const ballotRoot = document.getElementById("student-ballot");
  status.textContent = election.electionOpen ? "Voting open" : "Voting closed";
  status.classList.toggle("status-voted", election.electionOpen);
  status.classList.toggle("status-closed", !election.electionOpen);
  description.textContent = `${election.electionName} · ${election.electionDate}`;

  renderResults(election);

  if (election.hasVoted) {
    ballotRoot.innerHTML = `<div class="student-ballot-message"><strong>Ballot recorded</strong><span>Your anonymous ballot for ${escapeHtml(election.electionName)} has been counted across ${election.positions.length} position(s). You cannot submit another ballot.</span></div>`;
    return;
  }
  if (!election.electionOpen) {
    ballotRoot.innerHTML = `<div class="student-ballot-message"><strong>Voting is not open</strong><span>${election.resultsAnnounced ? "Voting has concluded and official results are published below." : "Check back when the election administrator opens voting."}</span></div>`;
    return;
  }
  ballotRoot.innerHTML = `<form id="student-ballot-form" class="student-ballot-form">${election.positions.map(position => {
    const candidates = election.candidates.filter(candidate => candidate.position === position);
    return `<fieldset class="student-ballot-position"><legend>${escapeHtml(position)}</legend>${candidates.map(candidate =>
      `<label class="student-candidate-choice"><input type="radio" name="${escapeHtml(position)}" value="${escapeHtml(candidate.id)}" required><span><strong>${escapeHtml(candidate.name)}</strong><small>${escapeHtml(candidate.faculty)} · ${escapeHtml(candidate.year)}${candidate.slogan ? ` · “${escapeHtml(candidate.slogan)}”` : ""}</small></span></label>`
    ).join("") || `<p class="subtitle">No candidates have been approved for this position.</p>`}</fieldset>`;
  }).join("")}<p class="student-ballot-privacy">Your student account is used only to prevent duplicate voting. Your candidate selections are stored separately from your identity.</p><button class="button button-primary auth-submit" type="submit">Review &amp; submit ballot</button></form>`;
}

function openBallotReviewModal(form, choices) {
  const summaryRows = currentElectionData.positions.map(position => {
    const candidate = currentElectionData.candidates.find(c => c.id === choices[position]);
    return `<div class="review-row"><span>${escapeHtml(position)}</span><strong>${escapeHtml(candidate ? candidate.name : "Not selected")}</strong></div>`;
  }).join("");
  modalRoot.innerHTML = `<div class="modal-backdrop" id="ballot-modal-backdrop"><section class="modal" role="dialog" aria-modal="true" aria-labelledby="review-modal-title"><div class="modal-head"><div><h2 id="review-modal-title">Confirm your ballot</h2><p>Review your selections carefully. You cannot change your vote after submission.</p></div><button class="modal-close" type="button" id="review-close-btn" aria-label="Close dialog">×</button></div><div class="review-list">${summaryRows}</div><div class="modal-actions"><button class="button button-secondary" type="button" id="review-back-btn">Go back</button><button class="button button-primary" type="button" id="review-confirm-btn">Cast final ballot</button></div></section></div>`;

  const closeReview = () => { modalRoot.innerHTML = ""; };
  document.getElementById("ballot-modal-backdrop").addEventListener("click", event => {
    if (event.target.id === "ballot-modal-backdrop") closeReview();
  });
  document.getElementById("review-close-btn").addEventListener("click", closeReview);
  document.getElementById("review-back-btn").addEventListener("click", closeReview);
  document.getElementById("review-confirm-btn").addEventListener("click", async event => {
    const confirmBtn = event.currentTarget;
    confirmBtn.disabled = true;
    confirmBtn.textContent = "Submitting…";
    setBusy(form, true, "Submitting…");
    try {
      const data = await request("/api/student/ballot", { choices });
      closeReview();
      homeMessage.classList.remove("error");
      setMessage(data.message, false, homeMessage);
      await loadElection(true);
    } catch (error) {
      closeReview();
      setMessage(error.message, true, homeMessage);
    } finally {
      if (form.isConnected) setBusy(form, false);
    }
  });
}

async function loadElection(force = false) {
  const ballotRoot = document.getElementById("student-ballot");
  try {
    const response = await fetch("/api/student/election", { credentials: "same-origin" });
    const data = await readJson(response);
    if (response.status === 401) {
      showLogin();
      return;
    }
    if (!response.ok) throw new Error(data.error || "Election information could not be loaded.");
    const snapshot = JSON.stringify(data);
    if (!force && snapshot === lastElectionSnapshot) return;
    lastElectionSnapshot = snapshot;
    renderElection(data);
  } catch (error) {
    ballotRoot.innerHTML = `<div class="student-ballot-message error"><strong>Unable to load ballot</strong><span>${escapeHtml(error.message)}</span></div>`;
  }
}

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

document.getElementById("login-form").addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget;
  setBusy(form, true, "Signing in…");
  setMessage("");
  try {
    const data = await request("/api/student/login", Object.fromEntries(new FormData(form)));
    form.reset();
    showStudent(data.student);
  } catch (error) {
    setMessage(error.message, true);
  } finally {
    setBusy(form, false);
  }
});

document.getElementById("student-password-form").addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget;
  setBusy(form, true, "Saving…");
  setMessage("", false, passwordMessage);
  try {
    const values = Object.fromEntries(new FormData(form));
    if (values.password !== values.confirmation) throw new Error("The passwords do not match.");
    const data = await request("/api/student/change-password", values);
    form.reset();
    showStudent(data.student);
  } catch (error) {
    setMessage(error.message, true, passwordMessage);
  } finally {
    setBusy(form, false);
  }
});

document.getElementById("change-password-toggle").addEventListener("click", () => {
  voluntaryPasswordForm.hidden = !voluntaryPasswordForm.hidden;
  if (!voluntaryPasswordForm.hidden) {
    document.getElementById("current-student-password").focus();
  }
});

voluntaryPasswordForm.addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget;
  setBusy(form, true, "Updating…");
  setMessage("", false, homeMessage);
  try {
    const values = Object.fromEntries(new FormData(form));
    if (values.password !== values.confirmation) throw new Error("The passwords do not match.");
    await request("/api/student/change-password", values);
    form.reset();
    form.hidden = true;
    homeMessage.classList.remove("error");
    setMessage("Your password has been updated.", false, homeMessage);
  } catch (error) {
    setMessage(error.message, true, homeMessage);
  } finally {
    setBusy(form, false);
  }
});

document.getElementById("student-home").addEventListener("submit", event => {
  if (event.target.id !== "student-ballot-form") return;
  event.preventDefault();
  const form = event.target;
  const choices = Object.fromEntries(new FormData(form));
  openBallotReviewModal(form, choices);
});

document.getElementById("logout-button").addEventListener("click", async event => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    await request("/api/student/logout", {});
    showLogin();
  } catch (error) {
    setMessage(error.message, true, homeMessage);
  } finally {
    button.disabled = false;
  }
});

async function restoreSession() {
  try {
    const response = await fetch("/api/student/session", { credentials: "same-origin" });
    if (response.status === 204) return;
    if (response.ok) {
      const data = await response.json();
      showStudent(data.student);
    } else {
      setMessage("Unable to restore your student session. Please sign in again.", true);
    }
  } catch {
    setMessage("Unable to connect to the portal. Please refresh and try again.", true);
  }
}

window.setInterval(() => {
  if (!studentHome.hidden && document.visibilityState === "visible" && !modalRoot.childElementCount) {
    loadElection(false);
  }
}, 10000);

restoreSession();
