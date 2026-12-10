const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const Database = require("better-sqlite3");
const { parse } = require("csv-parse/sync");
const {
  DATA_DIR,
  INITIAL_ADMIN_PASSWORD,
  INITIAL_ADMIN_USERNAME,
  INITIAL_STUDENT_PASSWORD,
  SCHOOLS,
  STUDY_YEARS
} = require("./config");

const DEFAULT_ELECTION_CONFIG = {
  electionOpen: false,
  electionName: "RUSA General Elections 2026",
  electionDate: "Schedule to be confirmed · 8:00 AM – 5:00 PM",
  candidates: [
    { id: "C001", name: "Angela Akinyi", faculty: "Education", year: "Year 3", position: "Chairperson", slogan: "A voice for every student" },
    { id: "C002", name: "Kevin Ouma", faculty: "SASSB", year: "Year 3", position: "Chairperson", slogan: "Together, we move forward" },
    { id: "C003", name: "Mercy Chebet", faculty: "INFOCOMS", year: "Year 2", position: "Vice Chairperson", slogan: "Listening. Leading. Delivering." },
    { id: "C004", name: "Peter Odhiambo", faculty: "SSAES", year: "Year 3", position: "Vice Chairperson", slogan: "Students first, always" },
    { id: "C005", name: "Faith Wambui", faculty: "SASSB", year: "Year 2", position: "Secretary General", slogan: "Clear communication, real change" },
    { id: "C006", name: "Samuel Kiplangat", faculty: "Education", year: "Year 3", position: "Secretary General", slogan: "A stronger association" },
    { id: "C007", name: "Immaculate Njeri", faculty: "Law", year: "Year 4", position: "Treasurer", slogan: "Accountable leadership, transparent finance" }
  ],
  positions: ["Chairperson", "Vice Chairperson", "Secretary General", "Treasurer"],
  stations: [
    { name: "Main Hall", area: "Main Campus · Ground floor", coordinator: "Election Commission Desk" },
    { name: "Education Block", area: "Education School · Room E12", coordinator: "Election Commission Desk" }
  ],
  resultsAnnounced: false,
  announcedAt: null,
  audit: [
    { message: "Candidate nominations approved", detail: "Election Commission · Main office", time: "Today, 9:15 AM", type: "♧" },
    { message: "Voter register verified", detail: "Election Commission · Main office", time: "Today, 8:40 AM", type: "♙" },
    { message: "Polling stations confirmed", detail: "Election Commission · Main office", time: "Yesterday, 3:20 PM", type: "⌖" }
  ]
};

fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new Database(path.join(DATA_DIR, "students.sqlite"));
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
  CREATE TABLE IF NOT EXISTS voters (
    student_id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    school TEXT NOT NULL DEFAULT 'Education',
    year TEXT NOT NULL DEFAULT 'Year 1',
    active INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS student_accounts (
    student_id TEXT PRIMARY KEY REFERENCES voters(student_id),
    password_salt TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    verified_at INTEGER NOT NULL,
    must_change_password INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS student_sessions (
    token_hash TEXT PRIMARY KEY,
    student_id TEXT NOT NULL REFERENCES student_accounts(student_id),
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS admin_accounts (
    username TEXT PRIMARY KEY COLLATE NOCASE,
    password_salt TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    must_change_password INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS admin_sessions (
    token_hash TEXT PRIMARY KEY,
    username TEXT NOT NULL REFERENCES admin_accounts(username),
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS election_config (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    state_json TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS ballots (
    ballot_id TEXT PRIMARY KEY,
    choices_json TEXT NOT NULL,
    mode TEXT NOT NULL,
    station TEXT,
    submitted_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS voter_ballots (
    student_id TEXT PRIMARY KEY REFERENCES voters(student_id),
    ballot_id TEXT NOT NULL UNIQUE REFERENCES ballots(ballot_id)
  );
  CREATE TABLE IF NOT EXISTS user_updates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    type TEXT NOT NULL,
    message TEXT NOT NULL,
    detail TEXT NOT NULL,
    student_id TEXT,
    created_at INTEGER NOT NULL
  );
`);

function runMigrations() {
  const studentAccountColumns = db.pragma("table_info(student_accounts)").map(column => column.name);
  if (!studentAccountColumns.includes("must_change_password")) {
    db.exec("ALTER TABLE student_accounts ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0");
    const resetExistingStudentPasswords = db.transaction(() => {
      const accounts = db.prepare("SELECT student_id FROM student_accounts").all();
      const update = db.prepare(`
        UPDATE student_accounts
        SET password_salt = ?, password_hash = ?, must_change_password = 1
        WHERE student_id = ?
      `);
      for (const account of accounts) {
        const salt = crypto.randomBytes(16).toString("hex");
        const hash = crypto.scryptSync(INITIAL_STUDENT_PASSWORD, salt, 64).toString("hex");
        update.run(salt, hash, account.student_id);
      }
    });
    resetExistingStudentPasswords();
  }

  const voterColumns = db.pragma("table_info(voters)").map(column => column.name);
  if (!voterColumns.includes("active")) {
    db.exec("ALTER TABLE voters ADD COLUMN active INTEGER NOT NULL DEFAULT 1");
  }
  if (!voterColumns.includes("school")) {
    db.exec("ALTER TABLE voters ADD COLUMN school TEXT NOT NULL DEFAULT 'Education'");
  }
  if (!voterColumns.includes("year")) {
    db.exec("ALTER TABLE voters ADD COLUMN year TEXT NOT NULL DEFAULT 'Year 1'");
  }

  if (!db.prepare("SELECT 1 FROM election_config WHERE id = 1").get()) {
    db.prepare("INSERT INTO election_config (id, state_json) VALUES (1, ?)")
      .run(JSON.stringify(DEFAULT_ELECTION_CONFIG));
  }

  if (!db.prepare("SELECT 1 FROM admin_accounts LIMIT 1").get()) {
    const salt = crypto.randomBytes(16).toString("hex");
    const hash = crypto.scryptSync(INITIAL_ADMIN_PASSWORD, salt, 64).toString("hex");
    db.prepare("INSERT INTO admin_accounts (username, password_salt, password_hash) VALUES (?, ?, ?)")
      .run(INITIAL_ADMIN_USERNAME, salt, hash);
  }
}

function importRoster() {
  const csvPath = path.join(DATA_DIR, "voters.csv");
  if (!fs.existsSync(csvPath)) throw new Error(`Required voter roster not found: ${csvPath}`);
  const rows = parse(fs.readFileSync(csvPath, "utf8"), {
    bom: true,
    columns: true,
    skip_empty_lines: true,
    trim: true
  });
  if (!rows.length) throw new Error("The voter roster CSV has no student records.");

  const ids = new Set();
  const emails = new Set();
  const insert = db.prepare(`
    INSERT INTO voters (student_id, name, email, school, year) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(student_id) DO UPDATE SET
      name = excluded.name,
      email = excluded.email,
      school = excluded.school,
      year = excluded.year,
      active = 1
  `);
  const importRows = db.transaction(records => {
    for (const row of records) {
      const studentId = String(row.student_id || "").trim().toUpperCase();
      const name = String(row.name || "").trim();
      const email = String(row.email || "").trim().toLowerCase();
      const school = String(row.school || "Education").trim();
      const year = String(row.year || "Year 1").trim();
      if (!studentId || !name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        throw new Error("Each voter roster row must have a student_id, name, and valid email.");
      }
      if (!SCHOOLS.includes(school) || !STUDY_YEARS.includes(year)) {
        throw new Error("Each voter roster row must have a valid school and year.");
      }
      if (ids.has(studentId) || emails.has(email)) {
        throw new Error("The voter roster contains duplicate student IDs or email addresses.");
      }
      ids.add(studentId);
      emails.add(email);
      insert.run(studentId, name, email, school, year);
    }
    const rosterIds = [...ids];
    if (rosterIds.length) {
      const placeholders = rosterIds.map(() => "?").join(", ");
      db.prepare(`UPDATE voters SET active = 0 WHERE active = 1 AND student_id NOT IN (${placeholders})`)
        .run(...rosterIds);
    }
  });
  importRows(rows);
}

const provisionStudentAccounts = db.transaction(() => {
  const students = db.prepare(`
    SELECT v.student_id
    FROM voters v
    LEFT JOIN student_accounts a ON a.student_id = v.student_id
    WHERE v.active = 1 AND a.student_id IS NULL
  `).all();
  const insert = db.prepare(`
    INSERT OR IGNORE INTO student_accounts
      (student_id, password_salt, password_hash, verified_at, must_change_password)
    VALUES (?, ?, ?, ?, 1)
  `);
  for (const student of students) {
    const salt = crypto.randomBytes(16).toString("hex");
    const hash = crypto.scryptSync(INITIAL_STUDENT_PASSWORD, salt, 64).toString("hex");
    insert.run(student.student_id, salt, hash, Date.now());
  }
});

runMigrations();
importRoster();
provisionStudentAccounts();

module.exports = {
  db,
  provisionStudentAccounts
};
