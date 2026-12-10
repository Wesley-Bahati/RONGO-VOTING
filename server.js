require("dotenv").config();

const { PORT } = require("./backend/config");
const { app, db } = require("./backend/app");

if (require.main === module) {
  const server = app.listen(PORT, () => {
    console.log(`Rongo Election Portal running at http://localhost:${PORT}`);
  });

  const shutdown = () => {
    server.close(() => {
      db.close();
      process.exit(0);
    });
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

module.exports = { app, db };
