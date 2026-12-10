const crypto = require("node:crypto");
const express = require("express");
const { INITIAL_STUDENT_PASSWORD } = require("../config");
const { db } = require("../db");
const {
  ballotLimiter,
  loginLimiter,
  requireSameOrigin,
  requireStudent,
  requireStudentSession
} = require("../middleware/auth");
const {
  clearSessionCookie,
  cookieToken,
  createSession,
  currentStudent,
  passwordHash,
  safeUser
} = require("../services/authService");
const {
  computeResults,
  currentElectionState,
  recordBallot
} = require("../services/electionService");
const { normalizedId } = require("../utils/httpError");

const router = express.Router();

router.get("/election", requireStudent, (req, res) => {
  const config = currentElectionState();
  const hasVoted = Boolean(db.prepare("SELECT 1 FROM voter_ballots WHERE student_id = ?").get(req.student.id));
  const payload = {
    electionOpen: config.electionOpen,
    electionName: config.electionName,
    electionDate: config.electionDate,
    positions: config.positions,
    candidates: config.candidates,
    hasVoted,
    resultsAnnounced: Boolean(config.resultsAnnounced),
    announcedAt: config.announcedAt || null
  };
  if (config.resultsAnnounced && !config.electionOpen) {
    payload.results = computeResults(config);
  }
  res.json(payload);
});

router.get("/results", requireStudent, (req, res) => {
  const config = currentElectionState();
  if (config.electionOpen || !config.resultsAnnounced) {
    return res.status(403).json({ error: "Official results have not been announced yet." });
  }
  res.json({
    electionName: config.electionName,
    electionDate: config.electionDate,
    announcedAt: config.announcedAt || null,
    results: computeResults(config)
  });
});

router.post("/ballot", requireSameOrigin, ballotLimiter, requireStudent, (req, res, next) => {
  try {
    recordBallot(req.student.id, req.body.choices, { mode: "Online" });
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
    if (!/^[A-Z0-9-]{4,24}$/.test(studentId) || password.length > 128) {
      return res.status(400).json({ error: "Enter a valid student ID and password." });
    }
    const account = db.prepare(`
      SELECT a.student_id, a.password_salt, a.password_hash, a.must_change_password
      FROM student_accounts a
      JOIN voters v ON v.student_id = a.student_id
      WHERE a.student_id = ? AND v.active = 1
    `).get(studentId);
    const salt = account ? account.password_salt : "rongo-login-dummy-salt";
    const expectedHash = account ? account.password_hash : await passwordHash("not-a-real-password", salt);
    const submittedHash = await passwordHash(password, salt);
    const matches = crypto.timingSafeEqual(Buffer.from(submittedHash, "hex"), Buffer.from(expectedHash, "hex"));
    if (!account || !matches) {
      return res.status(401).json({ error: "Student ID or password is incorrect." });
    }
    createSession(account.student_id, req, res);
    res.json({
      student: {
        ...safeUser(account.student_id),
        mustChangePassword: Boolean(account.must_change_password)
      }
    });
  } catch (error) {
    next(error);
  }
});

router.post("/change-password", requireSameOrigin, requireStudentSession, async (req, res, next) => {
  try {
    const currentPassword = String(req.body.currentPassword || "");
    const password = String(req.body.password || "");
    const confirmation = String(req.body.confirmation || "");
    if (!req.student.mustChangePassword) {
      const account = db.prepare("SELECT password_salt, password_hash FROM student_accounts WHERE student_id = ?")
        .get(req.student.id);
      const submittedCurrent = await passwordHash(currentPassword, account.password_salt);
      const currentMatches = crypto.timingSafeEqual(
        Buffer.from(submittedCurrent, "hex"),
        Buffer.from(account.password_hash, "hex")
      );
      if (!currentMatches) {
        return res.status(401).json({ error: "Current password is incorrect." });
      }
    }
    if (password.length < 10 || password.length > 128) {
      return res.status(400).json({ error: "Use a password between 10 and 128 characters." });
    }
    if (password !== confirmation) {
      return res.status(400).json({ error: "The passwords do not match." });
    }
    if (password === INITIAL_STUDENT_PASSWORD) {
      return res.status(400).json({ error: "Choose a password other than the initial password." });
    }
    const salt = crypto.randomBytes(16).toString("hex");
    const hash = await passwordHash(password, salt);
    db.prepare(`
      UPDATE student_accounts
      SET password_salt = ?, password_hash = ?, must_change_password = 0
      WHERE student_id = ?
    `).run(salt, hash, req.student.id);
    res.json({ student: { ...safeUser(req.student.id), mustChangePassword: false } });
  } catch (error) {
    next(error);
  }
});

router.get("/session", (req, res) => {
  const student = currentStudent(req);
  if (!student) return res.status(204).end();
  res.json({ student });
});

router.post("/logout", requireSameOrigin, (req, res) => {
  const token = cookieToken(req);
  if (token) {
    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
    db.prepare("DELETE FROM student_sessions WHERE token_hash = ?").run(tokenHash);
  }
  clearSessionCookie(req, res);
  res.status(204).end();
});

module.exports = router;
