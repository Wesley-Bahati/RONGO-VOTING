const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, before, test } = require("node:test");
const Database = require("better-sqlite3");

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "rongo-student-auth-"));
fs.copyFileSync(path.join(__dirname, "..", "data", "voters.csv"), path.join(dataDir, "voters.csv"));
const legacyDb = new Database(path.join(dataDir, "students.sqlite"));
legacyDb.exec(`
  CREATE TABLE voters (
    student_id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    school TEXT NOT NULL DEFAULT 'Education',
    year TEXT NOT NULL DEFAULT 'Year 1',
    active INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE student_accounts (
    student_id TEXT PRIMARY KEY REFERENCES voters(student_id),
    password_salt TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    verified_at INTEGER NOT NULL
  );
`);
const priorStudentPassword = "previous-student-password";
const priorStudentSalt = crypto.randomBytes(16).toString("hex");
legacyDb.prepare("INSERT INTO voters VALUES (?, ?, ?, ?, ?, 1)")
  .run("RU2021001", "Achieng' Atieno", "a.atieno@rongovarsity.ac.ke", "Education", "Year 1");
legacyDb.prepare("INSERT INTO student_accounts VALUES (?, ?, ?, ?)")
  .run("RU2021001", priorStudentSalt, crypto.scryptSync(priorStudentPassword, priorStudentSalt, 64).toString("hex"), Date.now());
legacyDb.close();
process.env.DATA_DIR = dataDir;
process.env.SESSION_SECRET = crypto.randomBytes(32).toString("hex");
delete process.env.DATABASE_URL;
delete process.env.POSTGRES_URL;

const requestFetch = global.fetch.bind(global);

const { app, db } = require("../server");
let server;
let origin;

before(async () => {
  server = await new Promise(resolve => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  origin = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  db.close();
  for (const file of fs.readdirSync(dataDir)) fs.unlinkSync(path.join(dataDir, file));
  fs.rmdirSync(dataDir);
});

async function post(route, body, cookie) {
  return requestFetch(`${origin}${route}`, {
    method: "POST",
    headers: {
      Origin: origin,
      "Content-Type": "application/json",
      ...(cookie ? { Cookie: cookie } : {})
    },
    body: JSON.stringify(body)
  });
}

async function put(route, body, cookie) {
  return requestFetch(`${origin}${route}`, {
    method: "PUT",
    headers: {
      Origin: origin,
      "Content-Type": "application/json",
      ...(cookie ? { Cookie: cookie } : {})
    },
    body: JSON.stringify(body)
  });
}

test("rostered students use the initial password and must change it before portal access", async () => {
  const priorPasswordLogin = await post("/api/student/login", {
    studentId: "RU2021001",
    password: priorStudentPassword
  });
  assert.equal(priorPasswordLogin.status, 401);

  const initialLogin = await post("/api/student/login", {
    studentId: "RU2021001",
    password: "student"
  });
  assert.equal(initialLogin.status, 200);
  assert.equal((await initialLogin.json()).student.mustChangePassword, true);
  const sessionCookie = initialLogin.headers.get("set-cookie").split(";")[0];

  const blockedElection = await requestFetch(`${origin}/api/student/election`, { headers: { Cookie: sessionCookie } });
  assert.equal(blockedElection.status, 403);

  const passwordChange = await post("/api/student/change-password", {
    password: "a-secure-password",
    confirmation: "a-secure-password"
  }, sessionCookie);
  assert.equal(passwordChange.status, 200);
  assert.equal((await passwordChange.json()).student.mustChangePassword, false);

  const rejectedInitialPassword = await post("/api/student/login", {
    studentId: "RU2021001",
    password: "student"
  });
  assert.equal(rejectedInitialPassword.status, 401);

  const login = await post("/api/student/login", {
    studentId: "RU2021001",
    password: "a-secure-password"
  });
  assert.equal(login.status, 200);
  assert.equal((await login.json()).student.mustChangePassword, false);
  const loginCookie = login.headers.get("set-cookie").split(";")[0];

  const logout = await post("/api/student/logout", {}, loginCookie);
  assert.equal(logout.status, 204);
  const loggedOut = await requestFetch(`${origin}/api/student/session`, { headers: { Cookie: loginCookie } });
  assert.equal(loggedOut.status, 204);

  db.prepare("UPDATE voters SET active = 0 WHERE student_id = ?").run("RU2021001");
  const removedFromRoster = await requestFetch(`${origin}/api/student/session`, { headers: { Cookie: loginCookie } });
  assert.equal(removedFromRoster.status, 204);
});

test("admin password rotation protects election controls and student ballots update the admin feed", async () => {
  const unauthorized = await requestFetch(`${origin}/api/admin/state`);
  assert.equal(unauthorized.status, 401);

  const initialLogin = await post("/api/admin/login", { username: "admin", password: "1234567890" });
  assert.equal(initialLogin.status, 200);
  assert.equal((await initialLogin.json()).mustChangePassword, true);
  const initialCookie = initialLogin.headers.get("set-cookie").split(";")[0];
  const blockedState = await requestFetch(`${origin}/api/admin/state`, { headers: { Cookie: initialCookie } });
  assert.equal(blockedState.status, 403);

  const changePassword = await post("/api/admin/change-password", {
    password: "VeryStrongAdminPass!234",
    confirmation: "VeryStrongAdminPass!234"
  }, initialCookie);
  assert.equal(changePassword.status, 200);
  assert.equal((await changePassword.json()).mustChangePassword, false);
  const adminCookie = changePassword.headers.get("set-cookie").split(";")[0];

  const oldPassword = await post("/api/admin/login", { username: "admin", password: "1234567890" });
  assert.equal(oldPassword.status, 401);
  const adminLogin = await post("/api/admin/login", { username: "admin", password: "VeryStrongAdminPass!234" });
  assert.equal(adminLogin.status, 200);
  const activeAdminCookie = adminLogin.headers.get("set-cookie").split(";")[0];

  const stateResponse = await requestFetch(`${origin}/api/admin/state`, { headers: { Cookie: activeAdminCookie } });
  assert.equal(stateResponse.status, 200);
  const state = await stateResponse.json();
  state.voters.push({
    id: "RU2099999",
    name: "Portal Provision Test",
    email: "portal-test@rongovarsity.ac.ke",
    faculty: "Education",
    year: "Year 1"
  });
  const provisionedVoter = await put("/api/admin/state", state, activeAdminCookie);
  assert.equal(provisionedVoter.status, 200);
  const provisionedLogin = await post("/api/student/login", {
    studentId: "RU2099999",
    password: "student"
  });
  assert.equal(provisionedLogin.status, 200);
  assert.equal((await provisionedLogin.json()).student.mustChangePassword, true);
  state.electionOpen = true;
  const opened = await put("/api/admin/state", state, activeAdminCookie);
  assert.equal(opened.status, 200);

  const initialStudentLogin = await post("/api/student/login", {
    studentId: "RU2021014",
    password: "student"
  });
  assert.equal(initialStudentLogin.status, 200);
  assert.equal((await initialStudentLogin.json()).student.mustChangePassword, true);
  const studentCookie = initialStudentLogin.headers.get("set-cookie").split(";")[0];
  const changeStudentPassword = await post("/api/student/change-password", {
    password: "another-secure-password",
    confirmation: "another-secure-password"
  }, studentCookie);
  assert.equal(changeStudentPassword.status, 200);

  const electionResponse = await requestFetch(`${origin}/api/student/election`, { headers: { Cookie: studentCookie } });
  assert.equal(electionResponse.status, 200);
  assert.equal((await electionResponse.json()).electionOpen, true);
  const invalidBallot = await post("/api/student/ballot", {
    choices: { Chairperson: "C001" }
  }, studentCookie);
  assert.equal(invalidBallot.status, 400);

  const choices = {
    Chairperson: "C001",
    "Vice Chairperson": "C003",
    "Secretary General": "C005",
    Treasurer: "C007"
  };
  const ballot = await post("/api/student/ballot", { choices }, studentCookie);
  assert.equal(ballot.status, 201);
  const duplicate = await post("/api/student/ballot", { choices }, studentCookie);
  assert.equal(duplicate.status, 409);

  const updatedStateResponse = await requestFetch(`${origin}/api/admin/state`, { headers: { Cookie: activeAdminCookie } });
  assert.equal(updatedStateResponse.status, 200);
  const updatedState = await updatedStateResponse.json();
  assert.equal(updatedState.registeredStudentCount, db.prepare("SELECT COUNT(*) AS count FROM voters WHERE active = 1").get().count);
  assert.equal(updatedState.ballots.length, 1);
  assert.ok(updatedState.votedStudentIds.includes("RU2021014"));
  const ballotUpdate = updatedState.userUpdates.find(update => update.type === "ballot");
  assert.ok(ballotUpdate);
  assert.doesNotMatch(JSON.stringify(ballotUpdate), /RU2021014|b\.otieno@/i);

  updatedState.electionName = "Attempted ballot-time edit";
  const lockedSetup = await put("/api/admin/state", updatedState, activeAdminCookie);
  assert.equal(lockedSetup.status, 409);
  const studentAdminAccess = await requestFetch(`${origin}/api/admin/state`, { headers: { Cookie: studentCookie } });
  assert.equal(studentAdminAccess.status, 401);

  // Voluntary student password change requires current password
  const voluntaryBadCurrent = await post("/api/student/change-password", {
    currentPassword: "wrong-password",
    password: "new-secure-password-2",
    confirmation: "new-secure-password-2"
  }, studentCookie);
  assert.equal(voluntaryBadCurrent.status, 401);
  const voluntaryGood = await post("/api/student/change-password", {
    currentPassword: "another-secure-password",
    password: "new-secure-password-2",
    confirmation: "new-secure-password-2"
  }, studentCookie);
  assert.equal(voluntaryGood.status, 200);

  // Admin resets student password back to initial password
  const resetStudentPw = await post("/api/admin/voters/reset-password", { studentId: "RU2021014" }, activeAdminCookie);
  assert.equal(resetStudentPw.status, 200);
  const reloginWithInitial = await post("/api/student/login", { studentId: "RU2021014", password: "student" });
  assert.equal(reloginWithInitial.status, 200);
  assert.equal((await reloginWithInitial.json()).student.mustChangePassword, true);
  const resetCookie = reloginWithInitial.headers.get("set-cookie").split(";")[0];
  await post("/api/student/change-password", {
    password: "restored-secure-password",
    confirmation: "restored-secure-password"
  }, resetCookie);

  // Student results are hidden while voting is open, visible after closing & announcing
  const openElectionStudent = await requestFetch(`${origin}/api/student/election`, { headers: { Cookie: resetCookie } });
  assert.equal((await openElectionStudent.json()).results, undefined);

  updatedState.electionName = state.electionName;
  updatedState.electionOpen = false;
  updatedState.resultsAnnounced = true;
  updatedState.announcedAt = new Date().toISOString();
  const announced = await put("/api/admin/state", updatedState, activeAdminCookie);
  assert.equal(announced.status, 200);

  const closedElectionStudent = await requestFetch(`${origin}/api/student/election`, { headers: { Cookie: resetCookie } });
  const closedPayload = await closedElectionStudent.json();
  assert.equal(closedPayload.resultsAnnounced, true);
  assert.equal(closedPayload.results.totalBallots, 1);

  // Reset election ballots works when voting is closed, then CSV import works again
  const resetElection = await post("/api/admin/election/reset", {}, activeAdminCookie);
  assert.equal(resetElection.status, 200);
  assert.equal((await resetElection.json()).state.ballots.length, 0);

  const csvImport = await post("/api/admin/voters/import", {
    csv: "student_id,name,email,school,year\nRU2024555,CSV Test Student,csv.test@rongovarsity.ac.ke,INFOCOMS,Year 2",
    mode: "merge"
  }, activeAdminCookie);
  assert.equal(csvImport.status, 200);
  assert.equal((await csvImport.json()).imported, 1);
});

test("page routes, redirects, CSP headers, and 404 responses work cleanly over HTTP", async () => {
  const loginPage = await requestFetch(`${origin}/admin/login`);
  assert.equal(loginPage.status, 200);
  const csp = loginPage.headers.get("content-security-policy");
  assert.doesNotMatch(csp, /upgrade-insecure-requests/i);

  const unauthSubpage = await requestFetch(`${origin}/voters`, { redirect: "manual" });
  assert.equal(unauthSubpage.status, 302);
  assert.equal(unauthSubpage.headers.get("location"), "/admin/login");

  const adminLogin = await post("/api/admin/login", { username: "admin", password: "VeryStrongAdminPass!234" });
  assert.equal(adminLogin.status, 200);
  const adminCookie = adminLogin.headers.get("set-cookie").split(";")[0];

  for (const route of ["/", "/voters", "/candidates", "/ballot", "/results", "/stations", "/audit"]) {
    const res = await requestFetch(`${origin}${route}`, { headers: { Cookie: adminCookie }, redirect: "manual" });
    assert.equal(res.status, 200, `Expected 200 for ${route}`);
  }

  const missingApi = await requestFetch(`${origin}/api/does-not-exist`);
  assert.equal(missingApi.status, 404);
  const missingPage = await requestFetch(`${origin}/does-not-exist`);
  assert.equal(missingPage.status, 404);
});

test("backend REST endpoints: health, public election, voters, station ballot, results, and audit", async () => {
  const health = await requestFetch(`${origin}/api/health`);
  assert.equal(health.status, 200);
  const healthBody = await health.json();
  assert.equal(healthBody.status, "ok");
  assert.equal(healthBody.database, "connected");

  const publicInfo = await requestFetch(`${origin}/api/election/public`);
  assert.equal(publicInfo.status, 200);
  assert.equal((await publicInfo.json()).results, undefined);

  const adminLogin = await post("/api/admin/login", { username: "admin", password: "VeryStrongAdminPass!234" });
  assert.equal(adminLogin.status, 200);
  const adminCookie = adminLogin.headers.get("set-cookie").split(";")[0];

  const votersRes = await requestFetch(`${origin}/api/admin/voters`, { headers: { Cookie: adminCookie } });
  assert.equal(votersRes.status, 200);
  assert.ok((await votersRes.json()).total >= 8);

  const stateRes = await requestFetch(`${origin}/api/admin/state`, { headers: { Cookie: adminCookie } });
  const state = await stateRes.json();
  state.electionOpen = true;
  const opened = await put("/api/admin/state", state, adminCookie);
  assert.equal(opened.status, 200);

  const stationBallot = await post("/api/admin/station-ballot", {
    studentId: "RU2022042",
    station: "Main Hall",
    choices: {
      Chairperson: "C002",
      "Vice Chairperson": "C004",
      "Secretary General": "C006",
      Treasurer: "C007"
    }
  }, adminCookie);
  assert.equal(stationBallot.status, 201);

  const resultsRes = await requestFetch(`${origin}/api/admin/results`, { headers: { Cookie: adminCookie } });
  assert.equal(resultsRes.status, 200);
  assert.equal((await resultsRes.json()).totalBallots, 1);

  const auditRes = await requestFetch(`${origin}/api/admin/audit`, { headers: { Cookie: adminCookie } });
  assert.equal(auditRes.status, 200);
  assert.ok((await auditRes.json()).userUpdates.length >= 1);

  state.electionOpen = false;
  state.resultsAnnounced = true;
  state.announcedAt = new Date().toISOString();
  await put("/api/admin/state", state, adminCookie);

  const publicAnnounced = await requestFetch(`${origin}/api/election/public`);
  assert.equal(publicAnnounced.status, 200);
  assert.equal((await publicAnnounced.json()).results.totalBallots, 1);

  await post("/api/admin/election/reset", {}, adminCookie);
});
