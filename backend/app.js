const express = require("express");
const helmet = require("helmet");
const { db, ready } = require("./db");
const adminRoutes = require("./routes/adminRoutes");
const studentRoutes = require("./routes/studentRoutes");
const publicRoutes = require("./routes/publicRoutes");

const app = express();
app.disable("x-powered-by");

app.use(helmet({
  hsts: process.env.NODE_ENV === "production",
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      styleSrc: ["'self'", "https://fonts.googleapis.com", "'unsafe-inline'"],
      fontSrc: ["'self'", "https://fonts.gstatic.com"],
      scriptSrc: ["'self'"],
      imgSrc: ["'self'", "data:"],
      connectSrc: ["'self'"],
      objectSrc: ["'none'"],
      frameAncestors: ["'none'"],
      upgradeInsecureRequests: null
    }
  }
}));

app.use(express.json({ limit: "4mb" }));

app.use(async (req, res, next) => {
  try {
    await ready;
    next();
  } catch (error) {
    next(error);
  }
});

app.use("/api/admin", adminRoutes);
app.use("/api/student", studentRoutes);
app.use(publicRoutes);

app.use((req, res) => {
  if (req.path.startsWith("/api/")) {
    return res.status(404).json({ error: "API endpoint not found." });
  }
  res.status(404).send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Page not found | Rongo Electoral Commission</title><link rel="stylesheet" href="/styles.css"></head><body class="student-page"><main class="student-shell"><section class="student-card" style="text-align:center"><div class="eyebrow">404 · PAGE NOT FOUND</div><h1>Page not found</h1><p class="subtitle" style="margin-bottom:20px">The page you requested does not exist on this portal.</p><div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap"><a class="button button-primary" href="/student">Student Portal</a><a class="button button-secondary" href="/admin/login">Admin Sign In</a></div></section></main></body></html>`);
});

app.use((error, req, res, next) => {
  console.error("Portal request failed:", error.message);
  if (res.headersSent) return next(error);
  res.status(error.status || 500).json({
    error: error.status ? error.message : "The request could not be completed. Please try again."
  });
});

module.exports = { app, db };
