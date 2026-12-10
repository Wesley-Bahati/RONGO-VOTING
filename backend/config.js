const path = require("node:path");

const ROOT_DIR = path.resolve(__dirname, "..");
const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = process.env.DATA_DIR || (process.env.VERCEL ? "/tmp/rongo-election" : path.join(ROOT_DIR, "data"));
const SESSION_SECRET = process.env.SESSION_SECRET;

if (!SESSION_SECRET || SESSION_SECRET.length < 32) {
  throw new Error("Set SESSION_SECRET to a random value of at least 32 characters.");
}

if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
  throw new Error("PORT must be a valid TCP port.");
}

module.exports = {
  ROOT_DIR,
  PORT,
  DATA_DIR,
  SESSION_SECRET,
  SESSION_COOKIE: "rongo_student_session",
  ADMIN_SESSION_COOKIE: "rongo_admin_session",
  SESSION_TTL_MS: 24 * 60 * 60 * 1000,
  ADMIN_SESSION_TTL_MS: 8 * 60 * 60 * 1000,
  INITIAL_ADMIN_USERNAME: process.env.INITIAL_ADMIN_USERNAME || "admin",
  INITIAL_ADMIN_PASSWORD: process.env.INITIAL_ADMIN_PASSWORD || "1234567890",
  INITIAL_STUDENT_PASSWORD: "student",
  SCHOOLS: ["Law", "Education", "SSAES", "SASSB", "INFOCOMS"],
  STUDY_YEARS: ["Year 1", "Year 2", "Year 3", "Year 4"]
};
