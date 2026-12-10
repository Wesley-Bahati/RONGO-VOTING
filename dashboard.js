const SCHOOLS = ["Law", "Education", "SSAES", "SASSB", "INFOCOMS"];
const STUDY_YEARS = ["Year 1", "Year 2", "Year 3", "Year 4"];

const pageNames = {
  dashboard: "Overview",
  voters: "Voter register",
  candidates: "Candidates",
  ballot: "Voting & ballot",
  results: "Live results",
  stations: "Polling stations",
  audit: "Audit trail"
};

function pageFromPath() {
  const segment = window.location.pathname.replace(/^\/+|\/+$/g, "").replace(/^admin\//, "");
  return pageNames[segment] ? segment : "dashboard";
}

let state;
let lastStateSnapshot = "";
let savingState = false;
let activePage = pageFromPath();
let voterSearch = "";
let voterFilter = "all";
let voterSchoolFilter = "all";
let candidateFilter = "all";
let auditFilter = "all";

const content = document.getElementById("app-content");
const modalRoot = document.getElementById("modal-root");
const toastRoot = document.getElementById("toast-root");

async function readJson(response) {
  if (response.status === 204) return {};
  try {
    return await response.json();
  } catch {
    return {};
  }
}

function handleAuthStatus(response) {
  if (response.status === 401) {
    window.location.assign("/admin/login");
    return true;
  }
  if (response.status === 403) {
    window.location.assign("/admin/login?change=1");
    return true;
  }
  return false;
}

function generateId(prefix = "C") {
  if (window.crypto && typeof window.crypto.randomUUID === "function") {
    return `${prefix}-${window.crypto.randomUUID()}`;
  }
  const bytes = new Uint8Array(8);
  window.crypto.getRandomValues(bytes);
  return `${prefix}-${Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("")}`;
}

async function apiRequest(url, method, body) {
  const response = await fetch(url, {
    method,
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  if (handleAuthStatus(response)) return null;
  const data = await readJson(response);
  if (!response.ok) throw new Error(data.error || "The request could not be completed.");
  return data;
}

async function saveState() {
  if (savingState) return false;
  savingState = true;
  try {
    const payload = {
      electionOpen: state.electionOpen,
      electionName: state.electionName,
      electionDate: state.electionDate,
      candidates: state.candidates,
      positions: state.positions,
      stations: state.stations,
      resultsAnnounced: state.resultsAnnounced,
      announcedAt: state.announcedAt,
      audit: state.audit,
      voters: state.voters
    };
    const data = await apiRequest("/api/admin/state", "PUT", payload);
    if (!data) return false;
    state = data;
    lastStateSnapshot = JSON.stringify(data);
    return true;
  } catch (error) {
    toast(error.message || "Changes could not be saved.", true);
    await loadServerState(false, true);
    return false;
  } finally {
    savingState = false;
  }
}

async function loadServerState(showError = true, forceRender = false) {
  try {
    const response = await fetch("/api/admin/state", { credentials: "same-origin" });
    if (handleAuthStatus(response)) return false;
    const data = await readJson(response);
    if (!response.ok) throw new Error(data.error || "Election data could not be loaded.");
    const snapshot = JSON.stringify(data);
    if (!forceRender && snapshot === lastStateSnapshot) return true;
    state = data;
    lastStateSnapshot = snapshot;
    const activeEl = document.activeElement;
    const editingInsideContent = activeEl && content.contains(activeEl) && ["INPUT", "SELECT", "TEXTAREA"].includes(activeEl.tagName);
    if (forceRender || (!editingInsideContent && !modalRoot.childElementCount)) {
      render();
    } else {
      document.getElementById("nav-voter-count").textContent = state.voters.length;
    }
    return true;
  } catch (error) {
    if (showError) {
      toast(error.message || "Election data could not be loaded.", true);
      content.innerHTML = `<section class="panel empty-state"><strong>Dashboard data could not be loaded</strong><p>${escapeHtml(error.message || "Please sign in again or refresh the page.")}</p><button class="button button-primary" type="button" onclick="window.location.reload()">Retry</button></section>`;
    }
    return false;
  }
}

function escapeHtml(value = "") {
  return String(value).replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
}

function initials(name) {
  return String(name || "").split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0] || "").join("").toUpperCase() || "?";
}

function selectOptions(values, selected = "") {
  return values.map(value => `<option value="${escapeHtml(value)}" ${value === selected ? "selected" : ""}>${escapeHtml(value)}</option>`).join("");
}

function toast(message, error = false) {
  const node = document.createElement("div");
  node.className = `toast${error ? " error" : ""}`;
  node.textContent = message;
  toastRoot.appendChild(node);
  window.setTimeout(() => node.remove(), 3400);
}

function addAudit(message, detail, type = "✓") {
  const now = new Date();
  const time = `Today, ${now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
  state.audit.unshift({ message, detail, time, type });
}

function voted(id) {
  return state.votedStudentIds.includes(id);
}

function totalTurnout() {
  return state.registeredStudentCount ? Math.round((state.ballots.length / state.registeredStudentCount) * 100) : 0;
}

function setupLocked() {
  return state.electionOpen || state.ballots.length > 0;
}

function timeGreeting() {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

function pageHeading(eyebrow, title, subtitle, actions = "") {
  return `<div class="page-heading"><div><div class="eyebrow">${eyebrow}</div><h1>${title}</h1><p class="subtitle">${subtitle}</p></div>${actions ? `<div class="heading-actions">${actions}</div>` : ""}</div>`;
}

function schoolTurnoutStats() {
  return SCHOOLS.map(school => {
    const eligible = state.voters.filter(voter => voter.faculty === school);
    const votedCount = eligible.filter(voter => voted(voter.id)).length;
    const percent = eligible.length ? Math.round((votedCount / eligible.length) * 100) : 0;
    return { school, eligible: eligible.length, votedCount, percent };
  });
}

function renderDashboard() {
  const onlineCount = state.ballots.filter(ballot => ballot.mode === "Online").length;
  const stationCount = state.ballots.length - onlineCount;
  const actions = `<button class="button button-secondary" data-action="election-settings" ${setupLocked() ? 'disabled title="Election settings are locked after voting starts"' : ""}>⚙ Election settings</button><button class="button button-primary" data-action="toggle-election">${state.electionOpen ? "Close voting" : "Open voting"}</button>`;
  return `${pageHeading("ELECTION OVERVIEW", `${timeGreeting()}, Election team`, `Here’s what’s happening with ${escapeHtml(state.electionName)}.`, actions)}
    <section class="stat-grid" aria-label="Election statistics">
      <article class="stat-card"><div class="stat-top"><span>Student accounts</span><span class="stat-icon">♙</span></div><div class="stat-number">${state.registeredStudentCount.toLocaleString()}</div><div class="stat-foot"><span class="positive">Verified</span> registered students</div></article>
      <article class="stat-card"><div class="stat-top"><span>Approved candidates</span><span class="stat-icon">♧</span></div><div class="stat-number">${state.candidates.length}</div><div class="stat-foot">Across ${state.positions.length} ballot positions</div></article>
      <article class="stat-card"><div class="stat-top"><span>Voter turnout</span><span class="stat-icon">↗</span></div><div class="stat-number">${totalTurnout()}%</div><div class="stat-foot">${state.ballots.length} of ${state.registeredStudentCount} registered students have voted</div></article>
      <article class="stat-card"><div class="stat-top"><span>Ballots cast</span><span class="stat-icon">▤</span></div><div class="stat-number">${state.ballots.length}</div><div class="stat-foot">${onlineCount} online <span>·</span> ${stationCount} in-person</div></article>
    </section>
    <section class="dashboard-grid">
      <article class="election-banner"><div class="banner-content"><div class="banner-eyebrow"><i></i>${state.electionOpen ? "VOTING IS OPEN" : state.ballots.length ? "VOTING IS CLOSED" : "SETUP IN PROGRESS"}</div><h2>${escapeHtml(state.electionName)}</h2><p>${state.electionOpen ? "The ballot is live. Signed-in, eligible students can cast a ballot through the student portal." : state.ballots.length ? "Voting has ended. Review the final tally and announce official results." : "Review the voter register, ballot positions, and polling stations before opening voting."}</p><div class="banner-bottom"><span class="banner-date">${escapeHtml(state.electionDate)} <span>· Rongo University</span></span><button class="banner-link" data-page="ballot">Preview ballot <span>→</span></button></div></div></article>
      <article class="panel turnout-panel"><div class="panel-header"><div><h2>Voter turnout</h2><p>Participation across all voting channels</p></div><span class="status-pill ${state.electionOpen ? "" : state.ballots.length ? "status-closed" : "status-draft"}">${state.electionOpen ? "LIVE" : state.ballots.length ? "CLOSED" : "SETUP"}</span></div><div class="turnout-big"><strong>${totalTurnout()}%</strong><span>of registered students</span></div><div class="progress-track"><span style="width:${Math.min(totalTurnout(), 100)}%"></span></div><div class="turnout-caption"><span>${state.ballots.length} voted</span><span>${Math.max(state.registeredStudentCount - state.ballots.length, 0)} remaining</span></div><div class="turnout-detail"><span>Online ballots</span><strong>${onlineCount}</strong></div><div class="turnout-detail" style="margin-top:0;border-top:0;padding-top:8px"><span>Polling station ballots</span><strong>${stationCount}</strong></div></article>
    </section>
    <section class="lower-grid">
      <article class="panel chart-panel"><div class="panel-header"><div><h2>Voting activity</h2><p>Ballots recorded by submission window</p></div><span class="status-pill">${state.ballots.length} BALLOTS</span></div><div class="chart-area">${renderActivityChart()}</div><div class="chart-legend"><span class="legend-item"><i class="legend-dot"></i>Online</span><span class="legend-item"><i class="legend-dot alt"></i>Polling station</span></div></article>
      <article class="panel"><div class="section-heading"><h2>Recent activity</h2><button class="text-button" data-page="audit">View audit trail →</button></div>${renderActivityList([...state.userUpdates, ...state.audit].slice(0, 4))}</article>
    </section>`;
}

function renderActivityChart() {
  const buckets = [
    { label: "Morning\n<10 AM", test: hour => hour < 10, online: 0, station: 0 },
    { label: "Mid-AM\n10–12", test: hour => hour >= 10 && hour < 12, online: 0, station: 0 },
    { label: "Midday\n12–2 PM", test: hour => hour >= 12 && hour < 14, online: 0, station: 0 },
    { label: "Afternoon\n2–4 PM", test: hour => hour >= 14 && hour < 16, online: 0, station: 0 },
    { label: "Evening\n4+ PM", test: hour => hour >= 16, online: 0, station: 0 }
  ];
  for (const ballot of state.ballots) {
    const hour = ballot.submittedAt ? new Date(ballot.submittedAt).getHours() : 12;
    const bucket = buckets.find(entry => entry.test(hour)) || buckets[2];
    if (ballot.mode === "Online") bucket.online += 1;
    else bucket.station += 1;
  }
  const maxValue = Math.max(...buckets.map(entry => Math.max(entry.online, entry.station)), 1);
  return buckets.map(item => {
    const onlineHeight = item.online ? Math.max(10, Math.round((item.online / maxValue) * 95)) : 3;
    const stationHeight = item.station ? Math.max(10, Math.round((item.station / maxValue) * 95)) : 3;
    return `<div class="chart-column" title="${escapeHtml(item.label.replace("\n", " "))}: ${item.online} online, ${item.station} in-person"><div class="chart-bar-wrap"><span class="chart-bar" style="height:${onlineHeight}%"></span><span class="chart-bar alt" style="height:${stationHeight}%"></span></div><span class="chart-label">${escapeHtml(item.label.split("\n")[1] || item.label)}</span></div>`;
  }).join("");
}

function renderActivityList(items) {
  if (!items.length) return `<div class="empty-state">No activity recorded yet.</div>`;
  return `<div class="activity-list">${items.map(item => `<div class="activity-item"><span class="activity-marker">${escapeHtml(item.type || "✓")}</span><div class="activity-copy"><strong>${escapeHtml(item.message)}</strong><small>${escapeHtml(item.detail)} · ${escapeHtml(item.time)}</small></div></div>`).join("")}</div>`;
}

function renderVoters() {
  const actions = `<div class="filter-row">
    <label class="search-box"><span>⌕</span><input id="voter-search" value="${escapeHtml(voterSearch)}" placeholder="Search name, ID, email" aria-label="Search voters"></label>
    <select class="filter-select" id="voter-school-filter" aria-label="Filter by school"><option value="all" ${voterSchoolFilter === "all" ? "selected" : ""}>All schools</option>${SCHOOLS.map(school => `<option value="${escapeHtml(school)}" ${voterSchoolFilter === school ? "selected" : ""}>${escapeHtml(school)}</option>`).join("")}</select>
    <select class="filter-select" id="voter-filter" aria-label="Filter voter status"><option value="all" ${voterFilter === "all" ? "selected" : ""}>All statuses</option><option value="voted" ${voterFilter === "voted" ? "selected" : ""}>Voted</option><option value="not-voted" ${voterFilter === "not-voted" ? "selected" : ""}>Not voted</option></select>
    <button class="button button-secondary" data-action="import-voters" ${setupLocked() ? 'disabled title="Import voters before polls open"' : ""}>↑ Import CSV</button>
    <button class="button button-primary" data-action="add-voter" ${setupLocked() ? 'disabled title="Register voters before polls open"' : ""}>＋ Add student</button>
  </div>`;
  const rows = state.voters.filter(voter => {
    const search = voterSearch.toLowerCase();
    const matchesText = !search || voter.name.toLowerCase().includes(search) || voter.id.toLowerCase().includes(search) || voter.email.toLowerCase().includes(search) || voter.faculty.toLowerCase().includes(search);
    const matchesSchool = voterSchoolFilter === "all" || voter.faculty === voterSchoolFilter;
    const matchesStatus = voterFilter === "all" || (voterFilter === "voted" ? voted(voter.id) : !voted(voter.id));
    return matchesText && matchesSchool && matchesStatus;
  });
  return `${pageHeading("ELECTION OFFICE", "Voter register", "Manage eligible Rongo University students, import rosters, and track participation.", actions)}
    <section class="panel"><div class="section-heading"><h2>Student register <span style="color:#9aa39e;font-size:9px;font-weight:400">(${rows.length} shown)</span></h2><button class="text-button" data-action="export-voters">↓ Export CSV</button></div><div class="table-wrap"><table><thead><tr><th>STUDENT</th><th>STUDENT ID</th><th>SCHOOL</th><th>YEAR</th><th>VOTING STATUS</th><th>ACTION</th></tr></thead><tbody>${rows.length ? rows.map(voter => `<tr><td><div class="person-cell"><span class="avatar">${initials(voter.name)}</span><span><strong>${escapeHtml(voter.name)}</strong><small>${escapeHtml(voter.email)}</small></span></div></td><td>${escapeHtml(voter.id)}</td><td>${escapeHtml(voter.faculty)}</td><td>${escapeHtml(voter.year)}</td><td><span class="status-pill ${voted(voter.id) ? "status-voted" : "status-pending"}">${voted(voter.id) ? "VOTED" : "NOT VOTED"}</span></td><td><div class="table-actions"><button class="icon-action" data-action="voter-details" data-id="${escapeHtml(voter.id)}">Manage</button></div></td></tr>`).join("") : `<tr><td colspan="6"><div class="empty-state"><strong>No students found</strong>Try another search or add a student to the register.</div></td></tr>`}</tbody></table></div><div class="table-meta">Showing ${rows.length} of ${state.voters.length} registered students · Voter identity is kept separate from ballot choices.</div></section>`;
}

function renderCandidates() {
  const actions = `<select class="filter-select" id="candidate-filter" aria-label="Filter candidates by position"><option value="all" ${candidateFilter === "all" ? "selected" : ""}>All positions</option>${state.positions.map(position => `<option value="${escapeHtml(position)}" ${candidateFilter === position ? "selected" : ""}>${escapeHtml(position)}</option>`).join("")}</select><button class="button button-primary" data-action="add-candidate" ${setupLocked() ? 'disabled title="Manage candidates before polls open"' : ""}>＋ Add candidate</button>`;
  const candidates = state.candidates.filter(candidate => candidateFilter === "all" || candidate.position === candidateFilter);
  const lockedAttr = setupLocked() ? 'disabled title="Locked while voting is open or ballots exist"' : "";
  return `${pageHeading("ELECTION OFFICE", "Candidates", "Manage ballot positions and approved student nominees.", actions)}
    <div class="panel" style="margin-bottom:15px"><div class="section-heading"><h2>Ballot positions</h2><div class="heading-actions"><span class="status-pill">${state.positions.length} POSITIONS</span><button class="button button-secondary button-small" data-action="add-position" ${lockedAttr}>＋ Add position</button></div></div><div class="table-wrap"><table><thead><tr><th>POSITION</th><th>CANDIDATES</th><th>BALLOT STATUS</th><th>ACTION</th></tr></thead><tbody>${state.positions.length ? state.positions.map(position => {
    const count = state.candidates.filter(candidate => candidate.position === position).length;
    return `<tr><td><strong style="color:#42544a;font-weight:600">${escapeHtml(position)}</strong></td><td>${count}</td><td><span class="status-pill ${count ? "" : "status-pending"}">${count ? "ON BALLOT" : "NEEDS CANDIDATE"}</span></td><td><div class="table-actions"><button class="icon-action" data-action="edit-position" data-position="${escapeHtml(position)}" ${lockedAttr}>Edit</button><button class="icon-action danger" data-action="delete-position" data-position="${escapeHtml(position)}" ${lockedAttr}>Remove</button></div></td></tr>`;
  }).join("") : `<tr><td colspan="4"><div class="empty-state"><strong>No ballot positions yet</strong>Add a position to start building the ballot.</div></td></tr>`}</tbody></table></div></div>
    <div class="section-heading" style="padding-left:0;padding-right:0;border:0"><h2>Approved candidates <span style="color:#9aa39e;font-size:9px;font-weight:400">(${candidates.length})</span></h2></div>
    <section class="candidate-grid">${candidates.length ? candidates.map(candidate => `<article class="candidate-card"><div class="candidate-top"><span class="avatar">${initials(candidate.name)}</span><div class="table-actions"><button class="icon-action" data-action="edit-candidate" data-id="${escapeHtml(candidate.id)}" ${lockedAttr}>Edit</button><button class="icon-action danger" data-action="delete-candidate" data-id="${escapeHtml(candidate.id)}" ${lockedAttr}>Remove</button></div></div><div class="candidate-info"><h3>${escapeHtml(candidate.name)}</h3><p>${escapeHtml(candidate.faculty)} · ${escapeHtml(candidate.year)}</p></div><div class="candidate-position">Running for <strong>${escapeHtml(candidate.position)}</strong></div><div class="candidate-footer"><span>“${escapeHtml(candidate.slogan || "Ready to serve students")}”</span><span>${escapeHtml(candidate.id)}</span></div></article>`).join("") : `<article class="panel empty-state"><strong>No candidates for this position</strong>Add a candidate to begin building the ballot.</article>`}</section>`;
}

function renderBallot() {
  const portalUrl = `${window.location.origin}/student`;
  return `${pageHeading("VOTING", "Voting & ballot", "Students sign in with their verified account at the student portal to cast their ballot.", `<button class="button button-secondary" data-action="copy-student-link">Copy student link</button><span class="status-pill ${state.electionOpen ? "" : "status-closed"}">${state.electionOpen ? "ELECTION OPEN" : "ELECTION CLOSED"}</span>`)}
    <section class="ballot-layout"><article class="panel"><div class="panel-header"><div><h2>Student ballot preview</h2><p>This is how positions and candidates appear on the student ballot.</p></div><span class="status-pill">${state.positions.length} POSITIONS</span></div><div class="ballot-panel">${state.positions.length ? state.positions.map(position => {
      const list = state.candidates.filter(candidate => candidate.position === position);
      return `<div class="ballot-preview-group"><h3>${escapeHtml(position)}</h3>${list.length ? list.map(candidate => `<div class="ballot-preview-item"><strong>${escapeHtml(candidate.name)}</strong><span>${escapeHtml(candidate.faculty)} · ${escapeHtml(candidate.year)}${candidate.slogan ? ` · “${escapeHtml(candidate.slogan)}”` : ""}</span></div>`).join("") : `<p class="subtitle">No candidates assigned yet.</p>`}</div>`;
    }).join("") : `<div class="empty-state"><strong>No ballot positions configured</strong>Add positions and candidates under Candidates.</div>`}<div class="privacy-note"><strong>Ballot privacy:</strong> Voter receipts are stored separately from anonymous candidate selections and duplicate submissions are rejected by the server.</div></div></article>
    <aside class="panel ballot-aside"><h2>Portal access</h2><p>Share this link with registered Rongo University students.</p><div class="info-box" style="margin-top:0;margin-bottom:14px"><a href="/student" target="_blank" rel="noopener">${escapeHtml(portalUrl)} →</a></div><div class="checklist">${state.positions.map(position => `<div class="check-item"><span>✓</span><div><strong>${escapeHtml(position)}</strong><br>${state.candidates.filter(candidate => candidate.position === position).length} candidate(s)</div></div>`).join("")}</div></aside></section>`;
}

function getTally(position) {
  const candidates = state.candidates.filter(candidate => candidate.position === position);
  const votes = candidates.map(candidate => ({
    candidate,
    count: state.ballots.reduce((sum, ballot) => sum + (ballot.choices[position] === candidate.id ? 1 : 0), 0)
  }));
  const total = votes.reduce((sum, row) => sum + row.count, 0);
  return { votes, total };
}

function renderResults() {
  const hasResults = state.ballots.length > 0;
  const announceButton = state.resultsAnnounced
    ? `<span class="status-pill">RESULTS ANNOUNCED</span>`
    : `<button class="button button-primary" data-action="announce-winner">Announce results</button>`;
  const resetButton = !state.electionOpen && hasResults
    ? `<button class="button button-secondary" data-action="reset-election">Reset ballots</button>`
    : "";
  const schoolStats = schoolTurnoutStats();
  return `${pageHeading("ELECTION OFFICE", "Live results", "Transparent vote counts by position, updated as ballots are submitted.", `<button class="button button-secondary" data-action="print-results">Print</button><button class="button button-secondary" data-action="export-results">↓ Export CSV</button>${resetButton}${announceButton}`)}
    <section class="results-summary"><div><h2>${state.electionOpen ? "Preliminary count" : state.resultsAnnounced ? "Official results" : "Final count"}</h2><p>${state.electionOpen ? "Results are provisional while voting remains open." : state.resultsAnnounced ? `Results announced ${escapeHtml(state.announcedAt || "")}. Students can now view official results in the student portal.` : "Voting is closed. Review the tally before announcing official results."} Ballots are anonymous.</p></div><div class="results-total"><strong>${state.ballots.length}</strong><span>total ballots cast · ${totalTurnout()}% turnout</span></div></section>
    <section class="results-grid">${state.positions.map(position => {
      const { votes, total } = getTally(position);
      const max = votes.length ? Math.max(...votes.map(row => row.count)) : 0;
      const tied = votes.filter(row => row.count === max && max > 0).length > 1;
      return `<article class="result-card"><h3>${escapeHtml(position)}</h3><p>${total} vote${total === 1 ? "" : "s"} counted</p>${hasResults && votes.length ? votes.sort((a, b) => b.count - a.count).map(row => {
        const percent = total ? Math.round((row.count / total) * 100) : 0;
        const isLeader = row.count === max && max > 0 && !tied;
        const winnerLabel = state.resultsAnnounced && isLeader ? "WINNER" : !state.electionOpen && isLeader ? "LEADING" : "";
        return `<div class="result-candidate"><div class="result-name"><strong>${escapeHtml(row.candidate.name)}${winnerLabel ? ` <span class="winner-label">· ${winnerLabel}</span>` : ""}</strong><span>${row.count} · ${percent}%</span></div><div class="result-track"><span style="width:${percent}%"></span></div></div>`;
      }).join("") : `<div class="result-empty">No ballots have been cast yet.</div>`}<div class="result-note">${state.resultsAnnounced ? tied ? "Tie — follow election rules to resolve." : "Official result announced" : state.electionOpen ? "Live provisional tally" : tied ? "Tie — follow election rules to resolve." : "Final tally pending official announcement."}</div></article>`;
    }).join("")}</section>
    <section class="panel" style="margin-top:15px"><div class="section-heading"><h2>Turnout by school</h2><span class="status-pill">${totalTurnout()}% OVERALL</span></div><div class="school-turnout-grid">${schoolStats.map(item => `<div class="school-turnout-card"><div class="result-name"><strong>${escapeHtml(item.school)}</strong><span>${item.votedCount}/${item.eligible} (${item.percent}%)</span></div><div class="result-track"><span style="width:${item.percent}%"></span></div></div>`).join("")}</div></section>`;
}

function renderStations() {
  const locations = state.stations;
  const lockedAttr = setupLocked() ? 'disabled title="Configure stations before polls open"' : "";
  const stationBallotBtn = state.electionOpen && locations.length
    ? `<button class="button button-secondary" data-action="station-ballot">＋ Record station ballot</button>`
    : "";
  return `${pageHeading("ELECTION OFFICE", "Polling stations", "Coordinate campus voting stations and desk coordinators.", `${stationBallotBtn}<button class="button button-primary" data-action="add-station" ${lockedAttr}>＋ Add station</button>`)}
    <div class="station-grid">${locations.length ? locations.map((station, index) => {
      const stationVotes = state.ballots.filter(ballot => ballot.mode === "Polling station" && ballot.station === station.name).length;
      return `<article class="station-card"><div class="station-card-head"><div><h3>${escapeHtml(station.name)}</h3><p>${escapeHtml(station.area)}</p></div><div class="table-actions"><span class="status-pill ${state.electionOpen ? "" : "status-closed"}">${state.electionOpen ? "OPEN" : "CLOSED"}</span><button class="icon-action" data-action="edit-station" data-index="${index}" ${lockedAttr}>Edit</button><button class="icon-action danger" data-action="delete-station" data-index="${index}" ${lockedAttr}>Remove</button></div></div><div class="station-meta"><div><span>Station coordinator</span><strong>${escapeHtml(station.coordinator)}</strong></div><div><span>Station code</span><strong>RU-${index + 1}H-2026</strong></div></div><div class="station-progress"><span>In-person ballots</span><div class="progress-track"><span style="width:${state.ballots.length ? Math.min(stationVotes / state.ballots.length * 100, 100) : 0}%"></span></div><strong>${stationVotes}</strong></div></article>`;
    }).join("") : `<article class="panel empty-state"><strong>No polling stations configured</strong>Add a station before opening voting.</article>`}</div>`;
}

function renderAudit() {
  const allItems = [
    ...state.userUpdates.map(item => ({ ...item, category: "ballot" })),
    ...state.audit.map(item => ({ ...item, category: "admin" }))
  ];
  const items = allItems.filter(item => auditFilter === "all" || item.category === auditFilter);
  const actions = `<select class="filter-select" id="audit-filter" aria-label="Filter audit events"><option value="all" ${auditFilter === "all" ? "selected" : ""}>All events</option><option value="ballot" ${auditFilter === "ballot" ? "selected" : ""}>Ballot events</option><option value="admin" ${auditFilter === "admin" ? "selected" : ""}>Admin actions</option></select><button class="button button-secondary" data-action="export-audit">↓ Export log</button>`;
  return `${pageHeading("ELECTION OFFICE", "Audit trail", "A chronological record of election administration and anonymous ballot activity.", actions)}
    <section class="panel"><div class="section-heading"><h2>Election activity</h2><span class="status-pill">${items.length} EVENTS</span></div>${items.length ? renderActivityList(items) : `<div class="empty-state">No matching activity has been recorded.</div>`}<div class="table-meta">Ballot events are anonymous and never reveal student choices.</div></section>`;
}

const pageRenderers = {
  dashboard: renderDashboard,
  voters: renderVoters,
  candidates: renderCandidates,
  ballot: renderBallot,
  results: renderResults,
  stations: renderStations,
  audit: renderAudit
};

function render() {
  if (!state) return;
  content.innerHTML = (pageRenderers[activePage] || renderDashboard)();
  document.getElementById("breadcrumb-current").textContent = pageNames[activePage] || "Overview";
  document.getElementById("nav-voter-count").textContent = state.voters.length;
  document.querySelectorAll(".nav-link").forEach(link => link.classList.toggle("active", link.dataset.page === activePage));
}

function goTo(page, push = true) {
  if (!pageRenderers[page]) return;
  activePage = page;
  if (push) {
    const targetUrl = page === "dashboard" ? "/" : `/${page}`;
    if (window.location.pathname !== targetUrl) {
      window.history.pushState({ page }, "", targetUrl);
    }
  }
  document.getElementById("sidebar").classList.remove("open");
  render();
}

function openModal(title, subtitle, bodyHtml, submitLabel, onSubmit, extraActions = "") {
  modalRoot.innerHTML = `<div class="modal-backdrop" data-action="close-modal"><section class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title"><div class="modal-head"><div><h2 id="modal-title">${escapeHtml(title)}</h2><p>${escapeHtml(subtitle)}</p></div><button class="modal-close" type="button" data-action="close-modal" aria-label="Close dialog">×</button></div><form id="modal-form">${bodyHtml}<div class="modal-actions">${extraActions}<button class="button button-secondary" type="button" data-action="close-modal">Cancel</button>${submitLabel ? `<button class="button button-primary" type="submit">${escapeHtml(submitLabel)}</button>` : ""}</div></form></section></div>`;
  modalRoot.querySelector(".modal").addEventListener("click", event => event.stopPropagation());
  modalRoot.querySelectorAll("[data-action='close-modal']").forEach(el => el.addEventListener("click", closeModal));
  modalRoot.querySelector("#modal-form").addEventListener("submit", async event => {
    event.preventDefault();
    if (!onSubmit) return;
    try {
      await onSubmit(new FormData(event.currentTarget));
    } catch (error) {
      toast(error.message || "The change could not be completed.", true);
    }
  });
  const firstInput = modalRoot.querySelector("input, select, textarea");
  if (firstInput) firstInput.focus();
}

function closeModal() {
  modalRoot.innerHTML = "";
}

function showVoterModal(existingVoter = null) {
  if (setupLocked()) return toast("Voter registration is locked after voting starts.", true);
  const editing = Boolean(existingVoter);
  openModal(editing ? "Edit student" : "Add student to register", editing ? "Update eligible student details." : "Register an eligible student voter.", `
    <div class="form-field"><label for="voter-name">Full name</label><input class="form-control" id="voter-name" name="name" value="${escapeHtml(existingVoter?.name || "")}" required></div>
    <div class="form-row"><div class="form-field"><label for="voter-id">Student ID</label><input class="form-control" id="voter-id" name="id" placeholder="RU2024001" value="${escapeHtml(existingVoter?.id || "")}" ${editing ? "readonly" : ""} required></div><div class="form-field"><label for="voter-year">Year of study</label><select class="form-control" id="voter-year" name="year">${selectOptions(STUDY_YEARS, existingVoter?.year || "Year 1")}</select></div></div>
    <div class="form-field"><label for="voter-faculty">School</label><select class="form-control" id="voter-faculty" name="faculty" required><option value="">Select school</option>${selectOptions(SCHOOLS, existingVoter?.faculty || "")}</select></div>
    <div class="form-field"><label for="voter-email">University email</label><input class="form-control" id="voter-email" name="email" type="email" value="${escapeHtml(existingVoter?.email || "")}" required></div>`,
    editing ? "Save changes" : "Add voter",
    async form => {
      const voter = Object.fromEntries(form.entries());
      voter.id = voter.id.trim().toUpperCase();
      voter.name = voter.name.trim();
      voter.email = voter.email.trim().toLowerCase();
      if (editing) {
        state.voters = state.voters.map(item => item.id === existingVoter.id ? voter : item);
        addAudit("Student details updated", `${voter.id} · ${voter.name}`, "♙");
      } else {
        if (state.voters.some(item => item.id.toLowerCase() === voter.id.toLowerCase())) {
          return toast("That student ID is already registered.", true);
        }
        state.voters.push(voter);
        addAudit("Student added to voter register", `${voter.id} · ${voter.name}`, "♙");
      }
      if (!await saveState()) return;
      closeModal();
      render();
      toast(editing ? "Student details updated." : "Student added to the voter register.");
    });
}

function showVoterDetailsModal(voterId) {
  const voter = state.voters.find(item => item.id === voterId);
  if (!voter) return;
  const locked = setupLocked();
  const hasVoted = voted(voter.id);
  openModal("Student details", `${voter.id} · ${hasVoted ? "Ballot submitted" : "Has not voted yet"}`, `
    <dl class="student-details" style="margin-top:0">
      <div><dt>Full name</dt><dd>${escapeHtml(voter.name)}</dd></div>
      <div><dt>University email</dt><dd>${escapeHtml(voter.email)}</dd></div>
      <div><dt>School &amp; year</dt><dd>${escapeHtml(voter.faculty)} · ${escapeHtml(voter.year)}</dd></div>
      <div><dt>Voting status</dt><dd>${hasVoted ? "Voted" : "Not voted"}</dd></div>
    </dl>
    <div class="modal-inline-actions">
      <button class="button button-secondary" type="button" id="modal-reset-voter-pw">Reset password to default</button>
      ${!locked ? `<button class="button button-secondary" type="button" id="modal-edit-voter">Edit student</button><button class="button button-danger" type="button" id="modal-delete-voter">Remove</button>` : ""}
    </div>`, "", null);

  document.getElementById("modal-reset-voter-pw").addEventListener("click", async () => {
    if (!window.confirm(`Reset ${voter.name}'s password to the initial password ("student")?`)) return;
    try {
      const data = await apiRequest("/api/admin/voters/reset-password", "POST", { studentId: voter.id });
      if (!data) return;
      state = data.state;
      lastStateSnapshot = JSON.stringify(state);
      closeModal();
      render();
      toast(data.message);
    } catch (error) {
      toast(error.message, true);
    }
  });

  if (!locked) {
    document.getElementById("modal-edit-voter").addEventListener("click", () => showVoterModal(voter));
    document.getElementById("modal-delete-voter").addEventListener("click", async () => {
      if (!window.confirm(`Remove ${voter.name} (${voter.id}) from the active voter register?`)) return;
      state.voters = state.voters.filter(item => item.id !== voter.id);
      addAudit("Student removed from voter register", `${voter.id} · ${voter.name}`, "♙");
      if (!await saveState()) return;
      closeModal();
      render();
      toast("Student removed from register.");
    });
  }
}

function showImportVotersModal() {
  if (setupLocked()) return toast("Voter import is locked after voting starts.", true);
  openModal("Import voters CSV", "Upload a CSV file or paste rows with columns: student_id,name,email,school,year.", `
    <div class="form-field"><label for="csv-file-input">CSV file</label><input class="form-control" id="csv-file-input" type="file" accept=".csv,text/csv"></div>
    <div class="form-field"><label for="csv-text-input">Or paste CSV content</label><textarea class="form-control" id="csv-text-input" name="csv" rows="5" placeholder="student_id,name,email,school,year&#10;RU2024001,Jane Doe,j.doe@rongovarsity.ac.ke,INFOCOMS,Year 2" required></textarea></div>
    <div class="form-field"><label for="csv-import-mode">Import mode</label><select class="form-control" id="csv-import-mode" name="mode"><option value="merge">Merge with existing register (recommended)</option><option value="replace">Replace entire register</option></select></div>`,
    "Import voters",
    async form => {
      const csv = String(form.get("csv") || "");
      const mode = String(form.get("mode") || "merge");
      if (mode === "replace" && !window.confirm("Replace the entire active voter register with this CSV?")) return;
      const data = await apiRequest("/api/admin/voters/import", "POST", { csv, mode });
      if (!data) return;
      state = data.state;
      lastStateSnapshot = JSON.stringify(state);
      closeModal();
      render();
      toast(`Imported ${data.imported} student(s) successfully.`);
    });

  document.getElementById("csv-file-input").addEventListener("change", async event => {
    const file = event.target.files?.[0];
    if (!file) return;
    document.getElementById("csv-text-input").value = await file.text();
  });
}

function showCandidateModal(existingCandidate = null) {
  if (setupLocked()) return toast("Candidate nominations are locked after voting starts.", true);
  if (!state.positions.length) return toast("Add a ballot position before adding candidates.", true);
  const editing = Boolean(existingCandidate);
  openModal(editing ? "Edit candidate" : "Add candidate", editing ? "Update nominee details." : "Add a nominee to an existing ballot position.", `
    <div class="form-field"><label for="candidate-name">Full name</label><input class="form-control" id="candidate-name" name="name" value="${escapeHtml(existingCandidate?.name || "")}" required></div>
    <div class="form-row"><div class="form-field"><label for="candidate-faculty">School</label><select class="form-control" id="candidate-faculty" name="faculty" required>${selectOptions(SCHOOLS, existingCandidate?.faculty || SCHOOLS[0])}</select></div><div class="form-field"><label for="candidate-year">Year of study</label><select class="form-control" id="candidate-year" name="year">${selectOptions(STUDY_YEARS, existingCandidate?.year || "Year 1")}</select></div></div>
    <div class="form-field"><label for="candidate-position">Ballot position</label><select class="form-control" id="candidate-position" name="position">${selectOptions(state.positions, existingCandidate?.position || state.positions[0])}</select></div>
    <div class="form-field"><label for="candidate-slogan">Campaign statement <span style="color:#a1aaa5;font-weight:400">(optional)</span></label><input class="form-control" id="candidate-slogan" name="slogan" maxlength="100" value="${escapeHtml(existingCandidate?.slogan || "")}"></div>`,
    editing ? "Save candidate" : "Add candidate",
    async form => {
      const candidate = Object.fromEntries(form.entries());
      candidate.name = candidate.name.trim();
      candidate.slogan = candidate.slogan.trim();
      if (editing) {
        candidate.id = existingCandidate.id;
        state.candidates = state.candidates.map(item => item.id === existingCandidate.id ? candidate : item);
        addAudit("Candidate updated", `${candidate.name} · ${candidate.position}`, "♧");
      } else {
        candidate.id = generateId("C");
        state.candidates.push(candidate);
        addAudit("Candidate added to ballot", `${candidate.name} · ${candidate.position}`, "♧");
      }
      if (!await saveState()) return;
      closeModal();
      render();
      toast(editing ? "Candidate updated." : "Candidate added to the ballot.");
    });
}

async function deleteCandidate(candidateId) {
  if (setupLocked()) return toast("Candidate nominations are locked after voting starts.", true);
  const candidate = state.candidates.find(item => item.id === candidateId);
  if (!candidate) return;
  if (!window.confirm(`Remove ${candidate.name} from ${candidate.position}?`)) return;
  state.candidates = state.candidates.filter(item => item.id !== candidateId);
  addAudit("Candidate removed from ballot", `${candidate.name} · ${candidate.position}`, "♧");
  if (!await saveState()) return;
  render();
  toast("Candidate removed.");
}

function showPositionModal() {
  if (setupLocked()) return toast("Ballot positions are locked after voting starts.", true);
  openModal("Add ballot position", "Add a position to the student association ballot.", `
    <div class="form-field"><label for="position-name">Position name</label><input class="form-control" id="position-name" name="position" placeholder="e.g. Treasurer" required></div>`, "Add position", async form => {
    const position = String(form.get("position") || "").trim();
    if (!position) return toast("Enter a position name.", true);
    if (state.positions.some(item => item.toLowerCase() === position.toLowerCase())) return toast("That ballot position already exists.", true);
    state.positions.push(position);
    addAudit("Ballot position added", position, "♧");
    if (!await saveState()) return;
    closeModal();
    render();
    toast("Ballot position added.");
  });
}

function showEditPositionModal(currentPosition) {
  if (setupLocked()) return toast("Ballot positions are locked after voting starts.", true);
  openModal("Edit ballot position", "Update the position and its existing candidate assignments.", `
    <div class="form-field"><label for="position-name">Position name</label><input class="form-control" id="position-name" name="position" value="${escapeHtml(currentPosition)}" required></div>`, "Save position", async form => {
    const position = String(form.get("position") || "").trim();
    if (!position) return toast("Enter a position name.", true);
    if (state.positions.some(item => item !== currentPosition && item.toLowerCase() === position.toLowerCase())) {
      return toast("That ballot position already exists.", true);
    }
    if (candidateFilter === currentPosition) candidateFilter = position;
    state.positions = state.positions.map(item => item === currentPosition ? position : item);
    state.candidates = state.candidates.map(candidate => candidate.position === currentPosition ? { ...candidate, position } : candidate);
    addAudit("Ballot position updated", `${currentPosition} → ${position}`, "♧");
    if (!await saveState()) return;
    closeModal();
    render();
    toast("Ballot position updated.");
  });
}

async function deletePosition(position) {
  if (setupLocked()) return toast("Ballot positions are locked after voting starts.", true);
  const attached = state.candidates.filter(candidate => candidate.position === position).length;
  const note = attached ? ` This will also remove ${attached} candidate(s) running for this position.` : "";
  if (!window.confirm(`Remove ballot position "${position}"?${note}`)) return;
  if (candidateFilter === position) candidateFilter = "all";
  state.positions = state.positions.filter(item => item !== position);
  state.candidates = state.candidates.filter(candidate => candidate.position !== position);
  addAudit("Ballot position removed", position, "♧");
  if (!await saveState()) return;
  render();
  toast("Ballot position removed.");
}

function showStationModal(existingIndex = null) {
  if (setupLocked()) return toast("Polling stations are locked after voting starts.", true);
  const editing = existingIndex !== null;
  const existing = editing ? state.stations[existingIndex] : null;
  if (editing && !existing) return;
  openModal(editing ? "Edit polling station" : "Add polling station", "Configure an approved campus voting location.", `
    <div class="form-field"><label for="station-name-input">Station name</label><input class="form-control" id="station-name-input" name="name" value="${escapeHtml(existing?.name || "")}" required></div>
    <div class="form-field"><label for="station-area-input">Location</label><input class="form-control" id="station-area-input" name="area" placeholder="Campus and room" value="${escapeHtml(existing?.area || "")}" required></div>
    <div class="form-field"><label for="station-coordinator">Coordinator</label><input class="form-control" id="station-coordinator" name="coordinator" value="${escapeHtml(existing?.coordinator || "")}" required></div>`,
    editing ? "Save station" : "Add station",
    async form => {
      const station = Object.fromEntries(form.entries());
      station.name = station.name.trim();
      station.area = station.area.trim();
      station.coordinator = station.coordinator.trim();
      if (state.stations.some((item, idx) => idx !== existingIndex && item.name.toLowerCase() === station.name.toLowerCase())) {
        return toast("A station with that name already exists.", true);
      }
      if (editing) {
        state.stations = state.stations.map((item, idx) => idx === existingIndex ? station : item);
        addAudit("Polling station updated", `${station.name} · ${station.area}`, "⌖");
      } else {
        state.stations.push(station);
        addAudit("Polling station configured", `${station.name} · ${station.area}`, "⌖");
      }
      if (!await saveState()) return;
      closeModal();
      render();
      toast(editing ? "Polling station updated." : "Polling station added.");
    });
}

async function deleteStation(index) {
  if (setupLocked()) return toast("Polling stations are locked after voting starts.", true);
  const station = state.stations[index];
  if (!station) return;
  if (!window.confirm(`Remove polling station "${station.name}"?`)) return;
  state.stations = state.stations.filter((_, idx) => idx !== index);
  addAudit("Polling station removed", station.name, "⌖");
  if (!await saveState()) return;
  render();
  toast("Polling station removed.");
}

function showStationBallotModal() {
  if (!state.electionOpen) return toast("Open voting before recording polling station ballots.", true);
  if (!state.stations.length) return toast("Configure a polling station first.", true);
  const positionFields = state.positions.map(position => {
    const candidates = state.candidates.filter(item => item.position === position);
    return `<div class="form-field"><label for="sb-${escapeHtml(position)}">${escapeHtml(position)}</label><select class="form-control" id="sb-${escapeHtml(position)}" name="choice:${escapeHtml(position)}" required><option value="">Select candidate</option>${candidates.map(candidate => `<option value="${escapeHtml(candidate.id)}">${escapeHtml(candidate.name)} (${escapeHtml(candidate.faculty)})</option>`).join("")}</select></div>`;
  }).join("");
  openModal("Record polling station ballot", "Verify the student ID and record an anonymous in-person ballot.", `
    <div class="form-row">
      <div class="form-field"><label for="sb-student-id">Student ID</label><input class="form-control" id="sb-student-id" name="studentId" placeholder="RU2021001" required></div>
      <div class="form-field"><label for="sb-station">Polling station</label><select class="form-control" id="sb-station" name="station" required>${selectOptions(state.stations.map(s => s.name))}</select></div>
    </div>
    ${positionFields}`,
    "Record ballot",
    async form => {
      const studentId = String(form.get("studentId") || "").trim().toUpperCase();
      const station = String(form.get("station") || "").trim();
      const choices = {};
      for (const position of state.positions) {
        choices[position] = String(form.get(`choice:${position}`) || "").trim();
      }
      const data = await apiRequest("/api/admin/station-ballot", "POST", { studentId, station, choices });
      if (!data) return;
      state = data.state;
      lastStateSnapshot = JSON.stringify(state);
      closeModal();
      render();
      toast(data.message);
    });
}

function showElectionSettings() {
  if (setupLocked()) return toast("Election settings are locked after voting starts.", true);
  openModal("Election settings", "Update the election name and scheduled date.", `
    <div class="form-field"><label for="election-name">Election name</label><input class="form-control" id="election-name" name="name" value="${escapeHtml(state.electionName)}" required></div>
    <div class="form-field"><label for="election-date">Schedule</label><input class="form-control" id="election-date" name="date" value="${escapeHtml(state.electionDate)}" required><span class="hint">Enter the election date and voting hours.</span></div>`, "Save settings", async form => {
    state.electionName = String(form.get("name") || "").trim();
    state.electionDate = String(form.get("date") || "").trim();
    addAudit("Election settings updated", state.electionName);
    if (!await saveState()) return;
    closeModal();
    render();
    toast("Election settings saved.");
  });
}

function showResetElectionModal() {
  if (state.electionOpen) return toast("Close voting before resetting election ballots.", true);
  openModal("Reset election ballots", "Clear all cast ballots and voter receipts to start a new election cycle. Voters, candidates, positions, and stations are preserved.", `
    <div class="form-field"><label for="reset-confirm">Type RESET to confirm</label><input class="form-control" id="reset-confirm" name="confirm" placeholder="RESET" required></div>`,
    "Reset ballots",
    async form => {
      if (String(form.get("confirm") || "").trim().toUpperCase() !== "RESET") {
        return toast('Type "RESET" to confirm clearing ballots.', true);
      }
      const data = await apiRequest("/api/admin/election/reset", "POST", {});
      if (!data) return;
      state = data.state;
      lastStateSnapshot = JSON.stringify(state);
      closeModal();
      render();
      toast(data.message);
    });
}

function showAdminAccountModal() {
  openModal("Admin account security", "Update your administrator password (minimum 12 characters).", `
    <div class="form-field"><label for="admin-current-pw">Current password</label><input class="form-control" id="admin-current-pw" name="currentPassword" type="password" autocomplete="current-password" required></div>
    <div class="form-field"><label for="admin-new-pw">New password</label><input class="form-control" id="admin-new-pw" name="password" type="password" minlength="12" maxlength="128" autocomplete="new-password" required></div>
    <div class="form-field"><label for="admin-confirm-pw">Confirm new password</label><input class="form-control" id="admin-confirm-pw" name="confirmation" type="password" minlength="12" maxlength="128" autocomplete="new-password" required></div>`,
    "Update password",
    async form => {
      const values = Object.fromEntries(form.entries());
      if (values.password !== values.confirmation) return toast("The passwords do not match.", true);
      const data = await apiRequest("/api/admin/change-password", "POST", values);
      if (!data) return;
      closeModal();
      toast("Administrator password updated.");
    });
}

function exportCsv(filename, rows) {
  const csv = rows.map(row => row.map(value => `"${String(value ?? "").replace(/"/g, '""')}"`).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function exportVoters() {
  exportCsv("rongo-voter-register.csv", [
    ["Student ID", "Name", "Email", "School", "Year", "Voting status"],
    ...state.voters.map(voter => [voter.id, voter.name, voter.email, voter.faculty, voter.year, voted(voter.id) ? "Voted" : "Not voted"])
  ]);
}

function exportResults() {
  exportCsv("rongo-election-results.csv", [
    ["Position", "Candidate", "Votes", "Percentage"],
    ...state.positions.flatMap(position => {
      const { votes, total } = getTally(position);
      return votes.map(row => [position, row.candidate.name, row.count, `${total ? Math.round((row.count / total) * 100) : 0}%`]);
    })
  ]);
}

function exportAudit() {
  exportCsv("rongo-election-audit.csv", [
    ["Event", "Detail", "Time"],
    ...[...state.userUpdates, ...state.audit].map(item => [item.message, item.detail, item.time])
  ]);
}

async function announceResults() {
  if (state.resultsAnnounced) return toast("Official results have already been announced.", true);
  if (state.electionOpen) return toast("Close voting before announcing official results.", true);
  if (!state.ballots.length) return toast("There are no ballots to announce.", true);
  const winners = state.positions.map(position => {
    const { votes } = getTally(position);
    const max = votes.length ? Math.max(...votes.map(row => row.count)) : 0;
    const leaders = votes.filter(row => row.count === max && max > 0);
    return `${position}: ${leaders.length === 1 ? leaders[0].candidate.name : "Tie"}`;
  });
  const confirmed = window.confirm(`Announce these results?\n\n${winners.join("\n")}\n\nStudents will be able to view the official results in the student portal.`);
  if (!confirmed) return;
  state.resultsAnnounced = true;
  state.announcedAt = new Date().toLocaleString();
  state.audit.unshift({ message: "Official election results announced", detail: winners.join(" · "), time: state.announcedAt, type: "✓" });
  if (!await saveState()) return;
  render();
  toast("Official election results announced.");
}

async function toggleElection() {
  if (!state.electionOpen) {
    if (!state.voters.length) return toast("Add eligible students before opening voting.", true);
    if (!state.positions.length) return toast("Add ballot positions before opening voting.", true);
    if (state.positions.some(position => !state.candidates.some(candidate => candidate.position === position))) {
      return toast("Every ballot position needs at least one candidate before opening voting.", true);
    }
    if (!state.stations.length) return toast("Configure at least one polling station before opening voting.", true);
  }
  const nextStatus = state.electionOpen ? "close" : "open";
  const message = state.electionOpen
    ? "Close voting now? Students will no longer be able to submit a ballot."
    : "Open voting now? Eligible students will be able to cast their ballot.";
  if (!window.confirm(message)) return;
  state.electionOpen = !state.electionOpen;
  if (state.electionOpen) {
    state.resultsAnnounced = false;
    state.announcedAt = null;
  }
  addAudit(`Election ${nextStatus === "close" ? "closed" : "opened"} for voting`, "Election Commission · Main office");
  if (!await saveState()) return;
  render();
  toast(`Voting ${state.electionOpen ? "opened" : "closed"}.`);
}

document.addEventListener("click", event => {
  const pageLink = event.target.closest("[data-page]");
  if (pageLink) {
    event.preventDefault();
    goTo(pageLink.dataset.page);
    return;
  }
  const action = event.target.closest("[data-action]");
  if (!action) return;
  switch (action.dataset.action) {
    case "add-voter": showVoterModal(); break;
    case "import-voters": showImportVotersModal(); break;
    case "voter-details": showVoterDetailsModal(action.dataset.id); break;
    case "add-candidate": showCandidateModal(); break;
    case "edit-candidate": showCandidateModal(state.candidates.find(item => item.id === action.dataset.id)); break;
    case "delete-candidate": deleteCandidate(action.dataset.id); break;
    case "add-position": showPositionModal(); break;
    case "edit-position": showEditPositionModal(action.dataset.position); break;
    case "delete-position": deletePosition(action.dataset.position); break;
    case "election-settings": showElectionSettings(); break;
    case "export-voters": exportVoters(); break;
    case "export-results": exportResults(); break;
    case "export-audit": exportAudit(); break;
    case "print-results": window.print(); break;
    case "announce-winner": announceResults(); break;
    case "reset-election": showResetElectionModal(); break;
    case "toggle-election": toggleElection(); break;
    case "close-modal": closeModal(); break;
    case "add-station": showStationModal(); break;
    case "station-ballot": showStationBallotModal(); break;
    case "edit-station": showStationModal(Number(action.dataset.index)); break;
    case "delete-station": deleteStation(Number(action.dataset.index)); break;
    case "admin-account": showAdminAccountModal(); break;
    case "copy-student-link": {
      const link = `${window.location.origin}/student`;
      if (navigator.clipboard) {
        navigator.clipboard.writeText(link).then(() => toast("Student portal link copied.")).catch(() => toast(link));
      } else {
        toast(link);
      }
      break;
    }
  }
});

document.addEventListener("input", event => {
  if (event.target.id === "voter-search") {
    voterSearch = event.target.value;
    const cursor = event.target.selectionStart;
    render();
    const input = document.getElementById("voter-search");
    if (input) {
      input.focus();
      input.setSelectionRange(cursor, cursor);
    }
  }
});

document.addEventListener("change", event => {
  if (event.target.id === "voter-filter") {
    voterFilter = event.target.value;
    render();
  } else if (event.target.id === "voter-school-filter") {
    voterSchoolFilter = event.target.value;
    render();
  } else if (event.target.id === "candidate-filter") {
    candidateFilter = event.target.value;
    render();
  } else if (event.target.id === "audit-filter") {
    auditFilter = event.target.value;
    render();
  }
});

window.addEventListener("popstate", () => {
  activePage = pageFromPath();
  render();
});

document.getElementById("mobile-menu").addEventListener("click", () => {
  document.getElementById("sidebar").classList.toggle("open");
});

document.getElementById("admin-logout").addEventListener("click", async event => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const response = await fetch("/api/admin/logout", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: "{}"
    });
    if (!response.ok) throw new Error("Admin sign-out could not be completed.");
    window.location.assign("/admin/login");
  } catch (error) {
    button.disabled = false;
    toast(error.message, true);
  }
});

loadServerState(true, true);
window.setInterval(() => {
  if (!savingState && document.visibilityState === "visible") loadServerState(false, false);
}, 10000);
