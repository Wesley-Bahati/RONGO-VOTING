const crypto = require("node:crypto");
const { parse } = require("csv-parse/sync");
const { SCHOOLS, STUDY_YEARS } = require("../config");
const { db, provisionStudentAccounts } = require("../db");
const { invalidRequest, normalizedEmail, normalizedId } = require("../utils/httpError");

function currentElectionState() {
  const row = db.prepare("SELECT state_json FROM election_config WHERE id = 1").get();
  return JSON.parse(row.state_json);
}

function adminState() {
  const config = currentElectionState();
  const voters = db.prepare(`
    SELECT student_id AS id, name, email, school AS faculty, year
    FROM voters
    WHERE active = 1
    ORDER BY student_id
  `).all();
  const ballots = db.prepare(`
    SELECT choices_json, mode, station, submitted_at
    FROM ballots
    ORDER BY submitted_at
  `).all().map(ballot => ({
    choices: JSON.parse(ballot.choices_json),
    mode: ballot.mode,
    ...(ballot.station ? { station: ballot.station } : {}),
    submittedAt: ballot.submitted_at,
    time: new Date(ballot.submitted_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
  }));
  const votedStudentIds = db.prepare("SELECT student_id FROM voter_ballots").all().map(row => row.student_id);
  const registeredStudentCount = db.prepare(`
    SELECT COUNT(*) AS count
    FROM student_accounts a
    JOIN voters v ON v.student_id = a.student_id
    WHERE v.active = 1
  `).get().count;
  const userUpdates = db.prepare(`
    SELECT u.id, u.type, u.message, u.detail, u.student_id, u.created_at, v.name, v.email
    FROM user_updates u
    LEFT JOIN voters v ON v.student_id = u.student_id
    ORDER BY u.id DESC
    LIMIT 30
  `).all().map(update => ({
    id: update.id,
    type: update.type,
    message: update.type === "registration" && update.name
      ? `New student registered: ${update.name}`
      : update.message,
    detail: update.type === "registration" && update.name
      ? `${update.student_id} · ${update.email}`
      : update.detail,
    time: new Date(update.created_at).toLocaleString()
  }));
  return { ...config, voters, ballots, votedStudentIds, registeredStudentCount, userUpdates };
}

function validatedElectionConfig(body) {
  if (!body || typeof body !== "object" || typeof body.electionOpen !== "boolean") {
    throw invalidRequest("Election settings are invalid.");
  }
  const electionName = String(body.electionName || "").trim();
  const electionDate = String(body.electionDate || "").trim();
  if (!electionName || electionName.length > 120 || !electionDate || electionDate.length > 120) {
    throw invalidRequest("Enter a valid election name and schedule.");
  }
  if (!Array.isArray(body.positions) || body.positions.length > 20) {
    throw invalidRequest("The ballot positions are invalid.");
  }
  const positions = body.positions.map(position => String(position).trim()).filter(Boolean);
  if (new Set(positions.map(position => position.toLowerCase())).size !== positions.length) {
    throw invalidRequest("Ballot positions must be unique.");
  }
  if (positions.some(position => position.length > 100)) {
    throw invalidRequest("Ballot position names must be 100 characters or fewer.");
  }
  if (!Array.isArray(body.candidates) || body.candidates.length > 1000) {
    throw invalidRequest("The candidate list is invalid.");
  }
  const candidates = body.candidates.map(candidate => {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
      throw invalidRequest("One or more candidate details are invalid.");
    }
    const value = {
      id: String(candidate.id || "").trim(),
      name: String(candidate.name || "").trim(),
      faculty: String(candidate.faculty || candidate.school || "").trim(),
      year: String(candidate.year || "").trim(),
      position: String(candidate.position || "").trim(),
      slogan: String(candidate.slogan || "").trim()
    };
    if (!value.id || value.id.length > 40 || !value.name || value.name.length > 100 ||
        !SCHOOLS.includes(value.faculty) || !STUDY_YEARS.includes(value.year) ||
        !positions.includes(value.position) || value.slogan.length > 160) {
      throw invalidRequest("One or more candidate details are invalid.");
    }
    return value;
  });
  if (new Set(candidates.map(candidate => candidate.id)).size !== candidates.length) {
    throw invalidRequest("Candidate IDs must be unique.");
  }
  if (!Array.isArray(body.stations) || body.stations.length > 100) {
    throw invalidRequest("Polling stations are invalid.");
  }
  const stations = body.stations.map(station => {
    if (!station || typeof station !== "object" || Array.isArray(station)) {
      throw invalidRequest("One or more polling station details are invalid.");
    }
    return {
      name: String(station.name || "").trim(),
      area: String(station.area || "").trim(),
      coordinator: String(station.coordinator || "").trim()
    };
  });
  if (stations.some(station => !station.name || station.name.length > 100 ||
      station.area.length > 160 || station.coordinator.length > 100) ||
      new Set(stations.map(station => station.name.toLowerCase())).size !== stations.length) {
    throw invalidRequest("One or more polling station details are invalid.");
  }
  const audit = Array.isArray(body.audit) ? body.audit.slice(0, 500).map(item => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw invalidRequest("Election activity entries are invalid.");
    }
    return {
      message: String(item.message || "").slice(0, 200),
      detail: String(item.detail || "").slice(0, 300),
      time: String(item.time || "").slice(0, 100),
      type: String(item.type || "✓").slice(0, 8)
    };
  }) : [];
  return {
    electionOpen: body.electionOpen,
    electionName,
    electionDate,
    candidates,
    positions,
    stations,
    resultsAnnounced: Boolean(body.resultsAnnounced),
    announcedAt: body.announcedAt ? String(body.announcedAt).slice(0, 100) : null,
    audit
  };
}

function saveAdminState(body) {
  const config = validatedElectionConfig(body);
  if (!Array.isArray(body.voters) || body.voters.length > 10000) {
    throw invalidRequest("The voter register is invalid.");
  }
  const voters = body.voters.map(voter => {
    if (!voter || typeof voter !== "object" || Array.isArray(voter)) {
      throw invalidRequest("One or more voter details are invalid.");
    }
    return {
      id: normalizedId(voter.id),
      name: String(voter.name || "").trim(),
      email: normalizedEmail(voter.email),
      faculty: String(voter.faculty || voter.school || "").trim(),
      year: String(voter.year || "").trim()
    };
  });
  const ids = new Set();
  const emails = new Set();
  for (const voter of voters) {
    if (!/^[A-Z0-9-]{4,24}$/.test(voter.id) || !voter.name || voter.name.length > 100 ||
        voter.email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(voter.email) ||
        !SCHOOLS.includes(voter.faculty) || !STUDY_YEARS.includes(voter.year)) {
      throw invalidRequest("One or more voter details are invalid.");
    }
    if (ids.has(voter.id) || emails.has(voter.email)) {
      throw invalidRequest("Student IDs and email addresses must be unique.");
    }
    ids.add(voter.id);
    emails.add(voter.email);
  }

  const current = currentElectionState();
  const ballotsCast = db.prepare("SELECT COUNT(*) AS count FROM ballots").get().count;
  const setupChanged = ["electionName", "electionDate", "positions", "candidates", "stations"]
    .some(key => JSON.stringify(current[key]) !== JSON.stringify(config[key]));
  const sortVoters = list => list.slice().sort((left, right) => left.id.localeCompare(right.id));
  const currentVoters = db.prepare(`
    SELECT student_id AS id, name, email, school AS faculty, year
    FROM voters
    WHERE active = 1
  `).all();
  const voterRegisterChanged = JSON.stringify(sortVoters(currentVoters)) !== JSON.stringify(sortVoters(voters));
  if ((current.electionOpen || ballotsCast > 0) && (setupChanged || voterRegisterChanged)) {
    throw invalidRequest("Election setup is locked while voting is open or ballots exist.", 409);
  }
  if (config.electionOpen) {
    const activeVoters = db.prepare("SELECT COUNT(*) AS count FROM voters WHERE active = 1").get().count;
    if (!activeVoters || !config.positions.length || !config.stations.length ||
        config.positions.some(position => !config.candidates.some(candidate => candidate.position === position))) {
      throw invalidRequest("Add eligible students, a polling station, and a candidate for each position before opening voting.", 409);
    }
  }

  const persist = db.transaction(() => {
    const upsertVoter = db.prepare(`
      INSERT INTO voters (student_id, name, email, school, year, active) VALUES (?, ?, ?, ?, ?, 1)
      ON CONFLICT(student_id) DO UPDATE SET
        name = excluded.name, email = excluded.email, school = excluded.school,
        year = excluded.year, active = 1
    `);
    const deactivateVoter = db.prepare("UPDATE voters SET active = 0 WHERE student_id = ?");
    for (const voter of voters) {
      upsertVoter.run(voter.id, voter.name, voter.email, voter.faculty, voter.year);
    }
    const keptIds = new Set(voters.map(voter => voter.id));
    for (const currentVoter of currentVoters) {
      if (!keptIds.has(currentVoter.id)) deactivateVoter.run(currentVoter.id);
    }
    provisionStudentAccounts();
    db.prepare("UPDATE election_config SET state_json = ? WHERE id = 1").run(JSON.stringify(config));
  });
  persist();
}

function recordBallot(studentId, choices, options = {}) {
  const mode = options.mode === "Polling station" ? "Polling station" : "Online";
  const station = mode === "Polling station" ? String(options.station || "").trim() : null;
  const config = currentElectionState();
  if (!config.electionOpen) throw invalidRequest("Voting is currently closed.", 409);

  const voter = db.prepare("SELECT student_id FROM voters WHERE student_id = ? AND active = 1").get(studentId);
  if (!voter) throw invalidRequest("Student not found in the active voter register.", 404);

  if (mode === "Polling station") {
    if (!station || !config.stations.some(item => item.name === station)) {
      throw invalidRequest("Select a valid polling station.");
    }
  }

  const hasVoted = db.prepare("SELECT 1 FROM voter_ballots WHERE student_id = ?").get(studentId);
  if (hasVoted) throw invalidRequest("A ballot has already been submitted for this student.", 409);
  if (!choices || typeof choices !== "object" || Array.isArray(choices) ||
      Object.keys(choices).length !== config.positions.length ||
      config.positions.some(position => !config.candidates.some(candidate =>
        candidate.position === position && candidate.id === choices[position]))) {
    throw invalidRequest("Select one valid candidate for every ballot position.");
  }

  const ballotId = crypto.randomUUID();
  const submittedAt = Date.now();
  const detail = mode === "Polling station"
    ? `An in-person ballot was recorded at ${station}.`
    : "A ballot was added to the live count.";
  const submit = db.transaction(() => {
    db.prepare("INSERT INTO ballots (ballot_id, choices_json, mode, station, submitted_at) VALUES (?, ?, ?, ?, ?)")
      .run(ballotId, JSON.stringify(choices), mode, station, submittedAt);
    db.prepare("INSERT INTO voter_ballots (student_id, ballot_id) VALUES (?, ?)").run(studentId, ballotId);
    db.prepare(`
      INSERT INTO user_updates (type, message, detail, created_at)
      VALUES ('ballot', 'An anonymous student ballot was submitted', ?, ?)
    `).run(detail, submittedAt);
  });
  try {
    submit();
  } catch (error) {
    if (error.code === "SQLITE_CONSTRAINT_PRIMARYKEY" || error.code === "SQLITE_CONSTRAINT_UNIQUE") {
      throw invalidRequest("A ballot has already been submitted for this student.", 409);
    }
    throw error;
  }
}

function computeResults(config) {
  const ballots = db.prepare("SELECT choices_json FROM ballots").all().map(row => JSON.parse(row.choices_json));
  const registeredVoters = db.prepare("SELECT COUNT(*) AS count FROM voters WHERE active = 1").get().count;
  const totalBallots = ballots.length;
  const turnoutPercent = registeredVoters ? Math.round((totalBallots / registeredVoters) * 100) : 0;
  const positions = config.positions.map(position => {
    const candidates = config.candidates
      .filter(candidate => candidate.position === position)
      .map(candidate => {
        const votes = ballots.reduce((sum, choices) => sum + (choices[position] === candidate.id ? 1 : 0), 0);
        return {
          id: candidate.id,
          name: candidate.name,
          faculty: candidate.faculty,
          year: candidate.year,
          votes
        };
      })
      .sort((a, b) => b.votes - a.votes);
    const totalVotes = candidates.reduce((sum, candidate) => sum + candidate.votes, 0);
    return {
      position,
      totalVotes,
      candidates: candidates.map(candidate => ({
        ...candidate,
        percent: totalVotes ? Math.round((candidate.votes / totalVotes) * 100) : 0
      }))
    };
  });
  return { totalBallots, registeredVoters, turnoutPercent, positions };
}

function appendAuditEntry(message, detail, type = "✓") {
  const config = currentElectionState();
  const time = `Today, ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
  config.audit = [{ message, detail, time, type }, ...(Array.isArray(config.audit) ? config.audit : [])].slice(0, 500);
  db.prepare("UPDATE election_config SET state_json = ? WHERE id = 1").run(JSON.stringify(config));
}

function importVotersCsv(csvText, mode = "merge") {
  const config = currentElectionState();
  const ballotsCast = db.prepare("SELECT COUNT(*) AS count FROM ballots").get().count;
  if (config.electionOpen || ballotsCast > 0) {
    throw invalidRequest("Voter register is locked while voting is open or ballots exist.", 409);
  }
  const trimmed = String(csvText || "").trim();
  const importMode = mode === "replace" ? "replace" : "merge";
  if (!trimmed) throw invalidRequest("Provide CSV content to import.");

  let rows;
  try {
    rows = parse(trimmed, { bom: true, columns: true, skip_empty_lines: true, trim: true });
  } catch {
    throw invalidRequest("Could not parse CSV. Expected columns: student_id,name,email,school,year.");
  }
  if (!rows.length) throw invalidRequest("The CSV contains no student rows.");
  if (rows.length > 5000) throw invalidRequest("Import at most 5,000 rows per batch.");

  const parsed = [];
  const seenIds = new Set();
  const seenEmails = new Set();
  for (const row of rows) {
    const id = normalizedId(row.student_id || row.id);
    const name = String(row.name || "").trim();
    const email = normalizedEmail(row.email);
    const school = String(row.school || row.faculty || "Education").trim();
    const year = String(row.year || "Year 1").trim();
    if (!/^[A-Z0-9-]{4,24}$/.test(id) || !name || name.length > 100 ||
        email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw invalidRequest(`Invalid student row (${id || "missing ID"}): require valid student_id, name, and email.`);
    }
    if (!SCHOOLS.includes(school) || !STUDY_YEARS.includes(year)) {
      throw invalidRequest(`Invalid school or year for ${id}. Schools: ${SCHOOLS.join(", ")}. Years: ${STUDY_YEARS.join(", ")}.`);
    }
    if (seenIds.has(id) || seenEmails.has(email)) {
      throw invalidRequest(`Duplicate student ID or email in CSV (${id}).`);
    }
    seenIds.add(id);
    seenEmails.add(email);
    parsed.push({ id, name, email, school, year });
  }

  const importTx = db.transaction(() => {
    if (importMode === "replace") {
      db.prepare("UPDATE voters SET active = 0").run();
    }
    const upsert = db.prepare(`
      INSERT INTO voters (student_id, name, email, school, year, active) VALUES (?, ?, ?, ?, ?, 1)
      ON CONFLICT(student_id) DO UPDATE SET
        name = excluded.name, email = excluded.email, school = excluded.school,
        year = excluded.year, active = 1
    `);
    for (const row of parsed) {
      const conflictingEmail = db.prepare("SELECT student_id FROM voters WHERE email = ? AND student_id != ?").get(row.email, row.id);
      if (conflictingEmail) {
        throw invalidRequest(`Email ${row.email} is already assigned to ${conflictingEmail.student_id}.`, 409);
      }
      upsert.run(row.id, row.name, row.email, row.school, row.year);
    }
    provisionStudentAccounts();
  });
  importTx();
  appendAuditEntry("Voter register CSV imported", `${parsed.length} student(s) (${importMode})`, "♙");
  return { imported: parsed.length, state: adminState() };
}

function resetElectionBallots() {
  const config = currentElectionState();
  if (config.electionOpen) {
    throw invalidRequest("Close voting before resetting election ballots.", 409);
  }
  const resetTx = db.transaction(() => {
    db.prepare("DELETE FROM voter_ballots").run();
    db.prepare("DELETE FROM ballots").run();
    db.prepare("DELETE FROM user_updates").run();
    config.resultsAnnounced = false;
    config.announcedAt = null;
    const time = `Today, ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
    config.audit = [
      { message: "Election ballots reset", detail: "Ballot box cleared for a new election cycle", time, type: "✓" },
      ...(config.audit || [])
    ].slice(0, 500);
    db.prepare("UPDATE election_config SET state_json = ? WHERE id = 1").run(JSON.stringify(config));
  });
  resetTx();
  return adminState();
}

module.exports = {
  currentElectionState,
  adminState,
  saveAdminState,
  recordBallot,
  computeResults,
  appendAuditEntry,
  importVotersCsv,
  resetElectionBallots
};
