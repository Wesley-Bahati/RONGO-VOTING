const path = require("node:path");
const express = require("express");
const { ROOT_DIR } = require("../config");
const { db } = require("../db");
const { currentAdmin } = require("../services/authService");
const { computeResults, currentElectionState } = require("../services/electionService");

const ADMIN_PAGE_ROUTES = [
  "/",
  "/dashboard",
  "/voters",
  "/candidates",
  "/ballot",
  "/results",
  "/stations",
  "/audit",
  "/admin/dashboard",
  "/admin/voters",
  "/admin/candidates",
  "/admin/ballot",
  "/admin/results",
  "/admin/stations",
  "/admin/audit"
];

const router = express.Router();

router.get("/api/health", async (req, res) => {
  try {
    const voterResult = await db.query(`SELECT COUNT(*) AS count FROM voters WHERE active = ${db.isPostgres ? "TRUE" : "1"}`);
    const config = await currentElectionState();
    res.json({
      status: "ok",
      database: "connected",
      electionName: config.electionName,
      electionOpen: Boolean(config.electionOpen),
      activeVoters: Number(voterResult.rows[0].count),
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    res.status(503).json({ status: "error", database: "unavailable" });
  }
});

router.get("/api/election/public", async (req, res) => {
  const config = await currentElectionState();
  const payload = {
    electionName: config.electionName,
    electionDate: config.electionDate,
    electionOpen: Boolean(config.electionOpen),
    resultsAnnounced: Boolean(config.resultsAnnounced),
    announcedAt: config.announcedAt || null,
    positions: config.positions
  };
  if (config.resultsAnnounced && !config.electionOpen) {
    payload.results = await computeResults(config);
  }
  res.json(payload);
});

router.get("/student", (req, res) => res.sendFile(path.join(ROOT_DIR, "student.html")));
router.get("/student.html", (req, res) => res.redirect(301, "/student"));
router.get(["/student/login", "/login"], (req, res) => res.redirect(302, "/student"));
router.get("/admin/login", (req, res) => res.sendFile(path.join(ROOT_DIR, "admin-login.html")));
router.get(["/admin-login", "/admin-login.html"], (req, res) => res.redirect(302, "/admin/login"));
router.get("/admin", (req, res) => res.redirect(302, "/"));
router.get("/assets/logo-ru.png", (req, res) => res.sendFile(path.join(ROOT_DIR, "assets", "logo-ru.png")));
router.get("/favicon.ico", (req, res) => res.sendFile(path.join(ROOT_DIR, "assets", "logo-ru.png")));
router.get("/styles.css", (req, res) => res.sendFile(path.join(ROOT_DIR, "styles.css")));
router.get("/student.js", (req, res) => res.sendFile(path.join(ROOT_DIR, "student.js")));
router.get("/admin.js", (req, res) => res.sendFile(path.join(ROOT_DIR, "admin.js")));
router.get("/app.js", (req, res) => res.sendFile(path.join(ROOT_DIR, "app.js")));
router.get("/index.html", (req, res) => res.redirect(301, "/"));

router.get(ADMIN_PAGE_ROUTES, async (req, res) => {
  const admin = await currentAdmin(req);
  if (!admin) return res.redirect(302, "/admin/login");
  if (admin.mustChangePassword) return res.redirect(302, "/admin/login?change=1");
  res.sendFile(path.join(ROOT_DIR, "index.html"));
});

module.exports = router;
