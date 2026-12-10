const crypto = require("node:crypto");
const {
  ADMIN_SESSION_COOKIE,
  ADMIN_SESSION_TTL_MS,
  SESSION_COOKIE,
  SESSION_TTL_MS
} = require("../config");
const { db } = require("../db");

function passwordHash(password, salt) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (error, derivedKey) => {
      if (error) reject(error);
      else resolve(derivedKey.toString("hex"));
    });
  });
}

function cookieToken(req, cookieName = SESSION_COOKIE) {
  const cookie = (req.headers.cookie || "").split(";").map(value => value.trim())
    .find(value => value.startsWith(`${cookieName}=`));
  if (!cookie) return "";
  try {
    return decodeURIComponent(cookie.slice(cookieName.length + 1));
  } catch {
    return "";
  }
}

function shouldUseSecureCookie(req) {
  if (process.env.COOKIE_SECURE === "true") return true;
  if (!req) return false;
  return Boolean(req.secure || req.get("x-forwarded-proto") === "https");
}

function setSessionCookie(req, res, token, cookieName = SESSION_COOKIE, ttlMs = SESSION_TTL_MS) {
  const secure = shouldUseSecureCookie(req) ? "; Secure" : "";
  res.setHeader("Set-Cookie", `${cookieName}=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${ttlMs / 1000}${secure}`);
}

function clearSessionCookie(req, res, cookieName = SESSION_COOKIE) {
  const secure = shouldUseSecureCookie(req) ? "; Secure" : "";
  res.setHeader("Set-Cookie", `${cookieName}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secure}`);
}

async function createSession(studentId, req, res) {
  const token = crypto.randomBytes(32).toString("base64url");
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  const expiresAt = Date.now() + SESSION_TTL_MS;
  await db.query(
    "INSERT INTO student_sessions (token_hash, student_id, expires_at) VALUES ($1, $2, $3)",
    [tokenHash, studentId, expiresAt]
  );
  setSessionCookie(req, res, token);
}

async function currentStudent(req) {
  const token = cookieToken(req);
  if (!token) return null;
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  const result = await db.query(`
    SELECT v.student_id AS id, v.name, v.email, v.school AS faculty, v.year, a.must_change_password, s.expires_at
    FROM student_sessions s
    JOIN voters v ON v.student_id = s.student_id
    JOIN student_accounts a ON a.student_id = v.student_id
    WHERE s.token_hash = $1 AND v.active = ${db.isPostgres ? "TRUE" : "1"}
  `, [tokenHash]);
  const session = result.rows[0];
  if (!session) return null;
  if (session.expires_at < Date.now()) {
    await db.query("DELETE FROM student_sessions WHERE token_hash = $1", [tokenHash]);
    return null;
  }
  return {
    id: session.id,
    name: session.name,
    email: session.email,
    faculty: session.faculty,
    year: session.year,
    mustChangePassword: Boolean(session.must_change_password)
  };
}

async function createAdminSession(username, req, res) {
  const token = crypto.randomBytes(32).toString("base64url");
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  const expiresAt = Date.now() + ADMIN_SESSION_TTL_MS;
  await db.query(
    "INSERT INTO admin_sessions (token_hash, username, expires_at) VALUES ($1, $2, $3)",
    [tokenHash, username, expiresAt]
  );
  setSessionCookie(req, res, token, ADMIN_SESSION_COOKIE, ADMIN_SESSION_TTL_MS);
}

async function currentAdmin(req) {
  const token = cookieToken(req, ADMIN_SESSION_COOKIE);
  if (!token) return null;
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  const result = await db.query(`
    SELECT a.username, a.must_change_password, s.expires_at
    FROM admin_sessions s
    JOIN admin_accounts a ON a.username = s.username
    WHERE s.token_hash = $1
  `, [tokenHash]);
  const session = result.rows[0];
  if (!session) return null;
  if (session.expires_at < Date.now()) {
    await db.query("DELETE FROM admin_sessions WHERE token_hash = $1", [tokenHash]);
    return null;
  }
  return { username: session.username, mustChangePassword: Boolean(session.must_change_password), tokenHash };
}

async function safeUser(studentId) {
  const result = await db.query(
    `SELECT student_id AS id, name, email, school AS faculty, year
     FROM voters WHERE student_id = $1 AND active = ${db.isPostgres ? "TRUE" : "1"}`,
    [studentId]
  );
  return result.rows[0];
}

module.exports = {
  passwordHash,
  cookieToken,
  clearSessionCookie,
  createSession,
  currentStudent,
  createAdminSession,
  currentAdmin,
  safeUser
};
