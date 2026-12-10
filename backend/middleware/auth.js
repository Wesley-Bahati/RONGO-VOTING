const { rateLimit } = require("express-rate-limit");
const { currentAdmin, currentStudent } = require("../services/authService");

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "Too many sign-in attempts. Please try again later." }
});

const adminLoginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "Too many admin sign-in attempts. Please try again later." }
});

const ballotLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "Too many ballot submissions. Please try again later." }
});

function requireSameOrigin(req, res, next) {
  const source = req.get("origin") || req.get("referer");
  let sourceHost = "";
  try {
    sourceHost = new URL(source).host;
  } catch {
    return res.status(403).json({ error: "Request origin is not allowed." });
  }
  if (sourceHost !== req.get("host")) {
    return res.status(403).json({ error: "Request origin is not allowed." });
  }
  next();
}

async function requireAdminSession(req, res, next) {
  const admin = await currentAdmin(req);
  if (!admin) return res.status(401).json({ error: "Admin sign-in is required." });
  req.admin = admin;
  next();
}

async function requireAdmin(req, res, next) {
  const admin = await currentAdmin(req);
  if (!admin) return res.status(401).json({ error: "Admin sign-in is required." });
  if (admin.mustChangePassword) {
    return res.status(403).json({ error: "Change the initial admin password before continuing." });
  }
  req.admin = admin;
  next();
}

async function requireStudentSession(req, res, next) {
  const student = await currentStudent(req);
  if (!student) return res.status(401).json({ error: "Student sign-in is required." });
  req.student = student;
  next();
}

async function requireStudent(req, res, next) {
  try {
    const student = await currentStudent(req);
    if (!student) return res.status(401).json({ error: "Student sign-in is required." });
    if (student.mustChangePassword) {
      return res.status(403).json({ error: "Change your initial password before continuing." });
    }
    req.student = student;
    next();
  } catch (error) {
    next(error);
  }
}

module.exports = {
  loginLimiter,
  adminLoginLimiter,
  ballotLimiter,
  requireSameOrigin,
  requireAdminSession,
  requireAdmin,
  requireStudentSession,
  requireStudent
};
