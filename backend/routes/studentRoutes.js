const crypto = require("node:crypto");
const express = require("express");
const { INITIAL_STUDENT_PASSWORD } = require("../config");
const { db } = require("../db");
const { ballotLimiter, loginLimiter, requireSameOrigin, requireStudent, requireStudentSession } = require("../middleware/auth");
const { clearSessionCookie, cookieToken, createSession, currentStudent, passwordHash, safeUser } = require("../services/authService");
const { computeResults, currentElectionState, recordBallot } = require("../services/electionService");
const { normalizedId } = require("../utils/httpError");

const router = express.Router();

router.get("/election", requireStudent, async (req, res, next) => {
  try {
    const config = await currentElectionState();
    const hasVoted = await db.query("SELECT 1 FROM voter_ballots WHERE student_id = $1", [req.student.id]);
    const payload = {
      electionOpen: config.electionOpen,
      electionName: config.electionName,
      electionDate: config.electionDate,
      positions: config.positions,
      candidates: config.candidates,
      hasVoted: Boolean(hasVoted.rows[0]),
      resultsAnnounced: Boolean(config.resultsAnnounced),
      announcedAt: config.announcedAt || null
    };
    if (config.resultsAnnounced && !config.electionOpen) payload.results = await computeResults(config);
    res.json(payload);
  } catch (error) { next(error); }
});

router.get("/results", requireStudent, async (req, res, next) => {
  try {
    const config = await currentElectionState();
    if (config.electionOpen || !config.resultsAnnounced) return res.status(403).json({ error: "Official results have not been announced yet." });
    res.json({ electionName: config.electionName, electionDate: config.electionDate, announcedAt: config.announcedAt || null, results: await computeResults(config) });
  } catch (error) { next(error); }
});

router.post("/ballot", requireSameOrigin, ballotLimiter, requireStudent, async (req, res, next) => {
  try {
    await recordBallot(req.student.id, req.body.choices, { mode: "Online" });
    res.status(201).json({ message: "Your ballot has been submitted." });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    next(error);
  }
});

router.post("/login", requireSameOrigin, loginLimiter, async (req, res, next) => {
  try {
    const studentId = normalizedId(req.body.studentId);
    const password = String(req.body.password || "");
    if (!/^[A-Z0-9-]{4,24}$/.test(studentId) || password.length > 128) return res.status(400).json({ error: "Enter a valid student ID and password." });
    const result = await db.query(`
      SELECT a.student_id, a.password_salt, a.password_hash, a.must_change_password
      FROM student_accounts a JOIN voters v ON v.student_id = a.student_id
      WHERE a.student_id = $1 AND v.active = ${db.isPostgres ? "TRUE" : "1"}
    `, [studentId]);
    const account = result.rows[0];
    const salt = account ? account.password_salt : "rongo-login-dummy-salt";
    const expectedHash = account ? account.password_hash : await passwordHash("not-a-real-password", salt);
    const submittedHash = await passwordHash(password, salt);
    const matches = crypto.timingSafeEqual(Buffer.from(submittedHash, "hex"), Buffer.from(expectedHash, "hex"));
    if (!account || !matches) return res.status(401).json({ error: "Student ID or password is incorrect." });
    await createSession(account.student_id, req, res);
    res.json({ student: { ...(await safeUser(account.student_id)), mustChangePassword: Boolean(account.must_change_password) } });
  } catch (error) { next(error); }
});

router.post("/change-password", requireSameOrigin, requireStudentSession, async (req, res, next) => {
  try {
    const currentPassword = String(req.body.currentPassword || "");
    const password = String(req.body.password || "");
    const confirmation = String(req.body.confirmation || "");
    if (!req.student.mustChangePassword) {
      const accountResult = await db.query("SELECT password_salt, password_hash FROM student_accounts WHERE student_id = $1", [req.student.id]);
      const account = accountResult.rows[0];
      const submittedCurrent = await passwordHash(currentPassword, account.password_salt);
      if (!crypto.timingSafeEqual(Buffer.from(submittedCurrent, "hex"), Buffer.from(account.password_hash, "hex"))) return res.status(401).json({ error: "Current password is incorrect." });
    }
    if (password.length < 10 || password.length > 128) return res.status(400).json({ error: "Use a password between 10 and 128 characters." });
    if (password !== confirmation) return res.status(400).json({ error: "The passwords do not match." });
    if (password === INITIAL_STUDENT_PASSWORD) return res.status(400).json({ error: "Choose a password other than the initial password." });
    const salt = crypto.randomBytes(16).toString("hex");
    const hash = await passwordHash(password, salt);
    if (db.isPostgres) await db.query("UPDATE student_accounts SET password_salt = $1, password_hash = $2, must_change_password = FALSE WHERE student_id = $3", [salt, hash, req.student.id]);
    else await db.query("UPDATE student_accounts SET password_salt = $1, password_hash = $2, must_change_password = 0 WHERE student_id = $3", [salt, hash, req.student.id]);
    res.json({ student: { ...(await safeUser(req.student.id)), mustChangePassword: false } });
  } catch (error) { next(error); }
});

router.get("/session", async (req, res) => {
  const student = await currentStudent(req);
  if (!student) return res.status(204).end();
  res.json({ student });
});

router.post("/logout", requireSameOrigin, async (req, res) => {
  const token = cookieToken(req);
  if (token) {
    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
    await db.query("DELETE FROM student_sessions WHERE token_hash = $1", [tokenHash]);
  }
  clearSessionCookie(req, res);
  res.status(204).end();
});

module.exports = router;
