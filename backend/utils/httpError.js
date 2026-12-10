function invalidRequest(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function normalizedId(value) {
  return String(value || "").trim().toUpperCase();
}

function normalizedEmail(value) {
  return String(value || "").trim().toLowerCase();
}

module.exports = {
  invalidRequest,
  normalizedId,
  normalizedEmail
};
