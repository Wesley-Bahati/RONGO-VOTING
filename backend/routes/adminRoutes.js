const crypto = require("node:crypto");
const express = require("express");
const {
  ADMIN_SESSION_COOKIE,
  INITIAL_ADMIN_PASSWORD,
  INITIAL_STUDENT_PASSWORD
} = require("../config");
const { db } = require("../db");
const {
  adminLoginLimiter,
  requireAdmin,
  requireAdminSession,
  requireSameOrigin
} = require("../middleware/auth");
const {
  clearSessionCookie,
  cookieToken,
  createAdminSession,
  passwordHash
} = require("../services/authService");
const {
  adminState,
  appendAuditEntry,
  computeResults,
  currentElectionState,
  importVotersCsv,
  recordBallot,
  resetElectionBallots,
  saveAdminState
} = require("../services/electionService");
const { invalidRequest, normalizedId } = require("../utils/httpError");

const router = express.Router();

router.post("/login", requireSameOrigin, adminLoginLimiter, async (req, res, next) => {
  try {
    const username = String(req.body.username || "").trim();
    const password = String(req.body.password || "");
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(username) || password.length > 128) {
      return res.status(401).json({ error: "Admin username or password is incorrect." });
    }
    const account = db.prepare("SELECT username, password_salt, password_hash, must_change_password FROM admin_accounts WHERE username = ?")
      .get(username);
    const salt = account ? account.password_salt : "rongo-admin-dummy-salt";
    const expectedHash = account ? account.password_hash : await passwordHash("not-a-real-password", salt);
    const submittedHash = await passwordHash(password, salt);
    const matches = crypto.timingSafeEqual(Buffer.from(submittedHash, "hex"), Buffer.from(expectedHash, "hex"));
    if (!account || !matches) {
      return res.status(401).json({ error: "Admin username or password is incorrect." });
    }
    createAdminSession(account.username, req, res);
    res.json({
      username: account.username,
      mustChangePassword: Boolean(account.must_change_password)
    });
  } catch (error) {
    next(error);
  }
});

router.get("/session", (req, res) => {
  const { currentAdmin } = require("../services/authService");
  const admin = currentAdmin(req);
  if (!admin) return res.status(204).end();
  res.json({ username: admin.username, mustChangePassword: admin.mustChangePassword });
});

router.post("/change-password", requireSameOrigin, requireAdminSession, async (req, res, next) => {
  try {
    const currentPassword = String(req.body.currentPassword || "");
    const password = String(req.body.password || "");
    const confirmation = String(req.body.confirmation || "");
    if (!req.admin.mustChangePassword) {
      const account = db.prepare("SELECT password_salt, password_hash FROM admin_accounts WHERE username = ?")
        .get(req.admin.username);
      const submittedCurrent = await passwordHash(currentPassword, account.password_salt);
      const currentMatches = crypto.timingSafeEqual(
        Buffer.from(submittedCurrent, "hex"),
        Buffer.from(account.password_hash, "hex")
      );
      if (!currentMatches) {
        return res.status(401).json({ error: "Current password is incorrect." });
      }
    }
    if (password.length < 12 || password.length > 128) {
      return res.status(400).json({ error: "Use a password between 12 and 128 characters." });
    }
    if (password !== confirmation) {
      return res.status(400).json({ error: "The passwords do not match." });
    }
    if (password === INITIAL_ADMIN_PASSWORD) {
      return res.status(400).json({ error: "Choose a password other than the initial password." });
    }
    const salt = crypto.randomBytes(16).toString("hex");
    const hash = await passwordHash(password, salt);
    const updatePassword = db.transaction(() => {
      db.prepare("UPDATE admin_accounts SET password_salt = ?, password_hash = ?, must_change_password = 0 WHERE username = ?")
        .run(salt, hash, req.admin.username);
      db.prepare("DELETE FROM admin_sessions WHERE username = ?").run(req.admin.username);
    });
    updatePassword();
    createAdminSession(req.admin.username, req, res);
    res.json({ username: req.admin.username, mustChangePassword: false });
  } catch (error) {
    next(error);
  }
});

router.post("/logout", requireSameOrigin, (req, res) => {
  const token = cookieToken(req, ADMIN_SESSION_COOKIE);
  if (token) {
    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
    db.prepare("DELETE FROM admin_sessions WHERE token_hash = ?").run(tokenHash);
  }
  clearSessionCookie(req, res, ADMIN_SESSION_COOKIE);
  res.status(204).end();
});

router.get("/state", requireAdmin, (req, res) => {
  res.json(adminState());
});

router.put("/state", requireSameOrigin, requireAdmin, (req, res, next) => {
  try {
    saveAdminState(req.body);
    res.json(adminState());
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    next(error);
  }
});

router.get("/voters", requireAdmin, (req, res) => {
  const state = adminState();
  const votedSet = new Set(state.votedStudentIds);
  res.json({
    voters: state.voters.map(voter => ({ ...voter, hasVoted: votedSet.has(voter.id) })),
    total: state.voters.length
  });
});

router.post("/voters", requireSameOrigin, requireAdmin, (req, res, next) => {
  try {
    const current = adminState();
    const voter = {
      id: normalizedId(req.body.id || req.body.studentId),
      name: String(req.body.name || "").trim(),
      email: String(req.body.email || "").trim().toLowerCase(),
      faculty: String(req.body.faculty || req.body.school || "").trim(),
      year: String(req.body.year || "Year 1").trim()
    };
    if (current.voters.some(item => item.id === voter.id)) {
      throw invalidRequest("That student ID is already registered.", 409);
    }
    current.voters.push(voter);
    current.audit.unshift({
      message: "Student added to voter register",
      detail: `${voter.id} · ${voter.name}`,
      time: `Today, ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`,
      type: "♙"
    });
    saveAdminState(current);
    res.status(201).json({ voter, state: adminState() });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    next(error);
  }
});

router.delete("/voters/:id", requireSameOrigin, requireAdmin, (req, res, next) => {
  try {
    const targetId = normalizedId(req.params.id);
    const current = adminState();
    const existing = current.voters.find(item => item.id === targetId);
    if (!existing) throw invalidRequest("Student not found in active register.", 404);
    current.voters = current.voters.filter(item => item.id !== targetId);
    current.audit.unshift({
      message: "Student removed from voter register",
      detail: `${existing.id} · ${existing.name}`,
      time: `Today, ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`,
      type: "♙"
    });
    saveAdminState(current);
    res.json({ removedId: targetId, state: adminState() });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    next(error);
  }
});

router.post("/voters/reset-password", requireSameOrigin, requireAdmin, async (req, res, next) => {
  try {
    const studentId = normalizedId(req.body.studentId);
    if (!/^[A-Z0-9-]{4,24}$/.test(studentId)) {
      return res.status(400).json({ error: "Enter a valid student ID." });
    }
    const voter = db.prepare("SELECT student_id, name FROM voters WHERE student_id = ? AND active = 1").get(studentId);
    if (!voter) return res.status(404).json({ error: "Student not found in active register." });
    const salt = crypto.randomBytes(16).toString("hex");
    const hash = await passwordHash(INITIAL_STUDENT_PASSWORD, salt);
    const reset = db.transaction(() => {
      db.prepare(`
        INSERT INTO student_accounts (student_id, password_salt, password_hash, verified_at, must_change_password)
        VALUES (?, ?, ?, ?, 1)
        ON CONFLICT(student_id) DO UPDATE SET
          password_salt = excluded.password_salt,
          password_hash = excluded.password_hash,
          must_change_password = 1
      `).run(studentId, salt, hash, Date.now());
      db.prepare("DELETE FROM student_sessions WHERE student_id = ?").run(studentId);
    });
    reset();
    appendAuditEntry("Student password reset", `${voter.student_id} · ${voter.name}`, "♙");
    res.json({
      message: `Password for ${voter.name} (${voter.student_id}) reset to the initial password.`,
      state: adminState()
    });
  } catch (error) {
    next(error);
  }
});

router.post("/voters/import", requireSameOrigin, requireAdmin, (req, res, next) => {
  try {
    const result = importVotersCsv(req.body.csv, req.body.mode);
    res.json(result);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    next(error);
  }
});

router.post("/station-ballot", requireSameOrigin, requireAdmin, (req, res, next) => {
  try {
    const studentId = normalizedId(req.body.studentId);
    const station = String(req.body.station || "").trim();
    if (!/^[A-Z0-9-]{4,24}$/.test(studentId)) {
      throw invalidRequest("Enter a valid student ID.");
    }
    recordBallot(studentId, req.body.choices, { mode: "Polling station", station });
    res.status(201).json({
      message: `In-person ballot recorded at ${station}.`,
      state: adminState()
    });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    next(error);
  }
});

router.get("/results", requireAdmin, (req, res) => {
  const config = currentElectionState();
  res.json({
    electionOpen: config.electionOpen,
    resultsAnnounced: Boolean(config.resultsAnnounced),
    announcedAt: config.announcedAt || null,
    ...computeResults(config)
  });
});

router.get("/audit", requireAdmin, (req, res) => {
  const state = adminState();
  res.json({
    userUpdates: state.userUpdates,
    audit: state.audit
  });
});

router.post("/election/reset", requireSameOrigin, requireAdmin, (req, res, next) => {
  try {
    const state = resetElectionBallots();
    res.json({ message: "Election ballots have been cleared.", state });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    next(error);
  }
});

module.exports = router;
