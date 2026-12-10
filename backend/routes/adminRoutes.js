const crypto = require("node:crypto");
const express = require("express");
const { ADMIN_SESSION_COOKIE, INITIAL_ADMIN_PASSWORD, INITIAL_STUDENT_PASSWORD } = require("../config");
const { db } = require("../db");
const { adminLoginLimiter, requireAdmin, requireAdminSession, requireSameOrigin } = require("../middleware/auth");
const { clearSessionCookie, cookieToken, createAdminSession, passwordHash, currentAdmin } = require("../services/authService");
const { adminState, appendAuditEntry, computeResults, currentElectionState, importVotersCsv, recordBallot, resetElectionBallots, saveAdminState } = require("../services/electionService");
const { invalidRequest, normalizedId } = require("../utils/httpError");

const router = express.Router();

router.post("/login", requireSameOrigin, adminLoginLimiter, async (req, res, next) => {
  try {
    const username = String(req.body.username || "").trim();
    const password = String(req.body.password || "");
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(username) || password.length > 128) return res.status(401).json({ error: "Admin username or password is incorrect." });
    const accountResult = await db.query("SELECT username, password_salt, password_hash, must_change_password FROM admin_accounts WHERE LOWER(username) = LOWER($1)", [username]);
    const account = accountResult.rows[0];
    const salt = account ? account.password_salt : "rongo-admin-dummy-salt";
    const expectedHash = account ? account.password_hash : await passwordHash("not-a-real-password", salt);
    const submittedHash = await passwordHash(password, salt);
    const matches = crypto.timingSafeEqual(Buffer.from(submittedHash, "hex"), Buffer.from(expectedHash, "hex"));
    if (!account || !matches) return res.status(401).json({ error: "Admin username or password is incorrect." });
    await createAdminSession(account.username, req, res);
    res.json({ username: account.username, mustChangePassword: Boolean(account.must_change_password) });
  } catch (error) { next(error); }
});

router.get("/session", async (req, res) => {
  const admin = await currentAdmin(req);
  if (!admin) return res.status(204).end();
  res.json({ username: admin.username, mustChangePassword: admin.mustChangePassword });
});

router.post("/change-password", requireSameOrigin, requireAdminSession, async (req, res, next) => {
  try {
    const currentPassword = String(req.body.currentPassword || "");
    const password = String(req.body.password || "");
    const confirmation = String(req.body.confirmation || "");
    if (!req.admin.mustChangePassword) {
      const accountResult = await db.query("SELECT password_salt, password_hash FROM admin_accounts WHERE username = $1", [req.admin.username]);
      const account = accountResult.rows[0];
      const submittedCurrent = await passwordHash(currentPassword, account.password_salt);
      if (!crypto.timingSafeEqual(Buffer.from(submittedCurrent, "hex"), Buffer.from(account.password_hash, "hex"))) return res.status(401).json({ error: "Current password is incorrect." });
    }
    if (password.length < 12 || password.length > 128) return res.status(400).json({ error: "Use a password between 12 and 128 characters." });
    if (password !== confirmation) return res.status(400).json({ error: "The passwords do not match." });
    if (password === INITIAL_ADMIN_PASSWORD) return res.status(400).json({ error: "Choose a password other than the initial password." });
    const salt = crypto.randomBytes(16).toString("hex");
    const hash = await passwordHash(password, salt);
    await db.transaction(async tx => {
      if (db.isPostgres) {
        await tx.query("UPDATE admin_accounts SET password_salt = $1, password_hash = $2, must_change_password = FALSE WHERE username = $3", [salt, hash, req.admin.username]);
        await tx.query("DELETE FROM admin_sessions WHERE username = $1", [req.admin.username]);
      } else {
        tx.query("UPDATE admin_accounts SET password_salt = $1, password_hash = $2, must_change_password = 0 WHERE username = $3", [salt, hash, req.admin.username]);
        tx.query("DELETE FROM admin_sessions WHERE username = $1", [req.admin.username]);
      }
    });
    await createAdminSession(req.admin.username, req, res);
    res.json({ username: req.admin.username, mustChangePassword: false });
  } catch (error) { next(error); }
});

router.post("/logout", requireSameOrigin, async (req, res) => {
  const token = cookieToken(req, ADMIN_SESSION_COOKIE);
  if (token) await db.query("DELETE FROM admin_sessions WHERE token_hash = $1", [crypto.createHash("sha256").update(token).digest("hex")]);
  clearSessionCookie(req, res, ADMIN_SESSION_COOKIE);
  res.status(204).end();
});

router.get("/state", requireAdmin, async (req, res, next) => { try { res.json(await adminState()); } catch (error) { next(error); } });
router.put("/state", requireSameOrigin, requireAdmin, async (req, res, next) => {
  try { await saveAdminState(req.body); res.json(await adminState()); }
  catch (error) { if (error.status) return res.status(error.status).json({ error: error.message }); next(error); }
});
router.get("/voters", requireAdmin, async (req, res, next) => {
  try {
    const state = await adminState();
    const votedSet = new Set(state.votedStudentIds);
    res.json({ voters: state.voters.map(voter => ({ ...voter, hasVoted: votedSet.has(voter.id) })), total: state.voters.length });
  } catch (error) { next(error); }
});

router.post("/voters", requireSameOrigin, requireAdmin, async (req, res, next) => {
  try {
    const current = await adminState();
    const voter = { id: normalizedId(req.body.id || req.body.studentId), name: String(req.body.name || "").trim(), email: String(req.body.email || "").trim().toLowerCase(), faculty: String(req.body.faculty || req.body.school || "").trim(), year: String(req.body.year || "Year 1").trim() };
    if (current.voters.some(item => item.id === voter.id)) throw invalidRequest("That student ID is already registered.", 409);
    current.voters.push(voter);
    current.audit.unshift({ message: "Student added to voter register", detail: `${voter.id} · ${voter.name}`, time: `Today, ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`, type: "♙" });
    await saveAdminState(current); res.status(201).json({ voter, state: await adminState() });
  } catch (error) { if (error.status) return res.status(error.status).json({ error: error.message }); next(error); }
});

router.delete("/voters/:id", requireSameOrigin, requireAdmin, async (req, res, next) => {
  try {
    const targetId = normalizedId(req.params.id);
    const current = await adminState();
    const existing = current.voters.find(item => item.id === targetId);
    if (!existing) throw invalidRequest("Student not found in active register.", 404);
    current.voters = current.voters.filter(item => item.id !== targetId);
    current.audit.unshift({ message: "Student removed from voter register", detail: `${existing.id} · ${existing.name}`, time: `Today, ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`, type: "♙" });
    await saveAdminState(current); res.json({ removedId: targetId, state: await adminState() });
  } catch (error) { if (error.status) return res.status(error.status).json({ error: error.message }); next(error); }
});

router.post("/voters/reset-password", requireSameOrigin, requireAdmin, async (req, res, next) => {
  try {
    const studentId = normalizedId(req.body.studentId);
    if (!/^[A-Z0-9-]{4,24}$/.test(studentId)) return res.status(400).json({ error: "Enter a valid student ID." });
    const voterResult = await db.query(`SELECT student_id, name FROM voters WHERE student_id = $1 AND active = ${db.isPostgres ? "TRUE" : "1"}`, [studentId]);
    const voter = voterResult.rows[0];
    if (!voter) return res.status(404).json({ error: "Student not found in active register." });
    const salt = crypto.randomBytes(16).toString("hex");
    const hash = await passwordHash(INITIAL_STUDENT_PASSWORD, salt);
    await db.transaction(async tx => {
      if (db.isPostgres) {
        await tx.query(`
          INSERT INTO student_accounts (student_id, password_salt, password_hash, verified_at, must_change_password)
          VALUES ($1, $2, $3, $4, TRUE)
          ON CONFLICT (student_id) DO UPDATE SET password_salt = EXCLUDED.password_salt,
            password_hash = EXCLUDED.password_hash, must_change_password = TRUE
        `, [studentId, salt, hash, Date.now()]);
        await tx.query("DELETE FROM student_sessions WHERE student_id = $1", [studentId]);
      } else {
        tx.query(`
          INSERT INTO student_accounts (student_id, password_salt, password_hash, verified_at, must_change_password)
          VALUES (?, ?, ?, ?, 1)
          ON CONFLICT(student_id) DO UPDATE SET password_salt = excluded.password_salt,
            password_hash = excluded.password_hash, must_change_password = 1
        `, [studentId, salt, hash, Date.now()]);
        tx.query("DELETE FROM student_sessions WHERE student_id = $1", [studentId]);
      }
    });
    await appendAuditEntry("Student password reset", `${voter.student_id} · ${voter.name}`, "♙");
    res.json({ message: `Password for ${voter.name} (${voter.student_id}) reset to the initial password.`, state: await adminState() });
  } catch (error) { next(error); }
});

router.post("/voters/import", requireSameOrigin, requireAdmin, async (req, res, next) => {
  try { res.json(await importVotersCsv(req.body.csv, req.body.mode)); }
  catch (error) { if (error.status) return res.status(error.status).json({ error: error.message }); next(error); }
});

router.post("/station-ballot", requireSameOrigin, requireAdmin, async (req, res, next) => {
  try {
    const studentId = normalizedId(req.body.studentId);
    const station = String(req.body.station || "").trim();
    if (!/^[A-Z0-9-]{4,24}$/.test(studentId)) throw invalidRequest("Enter a valid student ID.");
    await recordBallot(studentId, req.body.choices, { mode: "Polling station", station });
    res.status(201).json({ message: `In-person ballot recorded at ${station}.`, state: await adminState() });
  } catch (error) { if (error.status) return res.status(error.status).json({ error: error.message }); next(error); }
});

router.get("/results", requireAdmin, async (req, res, next) => {
  try {
    const config = await currentElectionState();
    res.json({ electionOpen: config.electionOpen, resultsAnnounced: Boolean(config.resultsAnnounced), announcedAt: config.announcedAt || null, ...(await computeResults(config)) });
  } catch (error) { next(error); }
});
router.get("/audit", requireAdmin, async (req, res, next) => { try { const state = await adminState(); res.json({ userUpdates: state.userUpdates, audit: state.audit }); } catch (error) { next(error); } });
router.post("/election/reset", requireSameOrigin, requireAdmin, async (req, res, next) => {
  try { res.json({ message: "Election ballots have been cleared.", state: await resetElectionBallots() }); }
  catch (error) { if (error.status) return res.status(error.status).json({ error: error.message }); next(error); }
});

module.exports = router;
