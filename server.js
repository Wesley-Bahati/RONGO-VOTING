const path = require("node:path");
require("dotenv").config({ path: path.join(__dirname, ".env.local") });
require("dotenv").config();

const { PORT } = require("./backend/config");
const { app, db } = require("./backend/app");

if (require.main === module) {
  const server = app.listen(PORT, () => {
    console.log(`Rongo Election Portal running at http://localhost:${PORT}`);
  });

  const shutdown = () => {
    server.close(async () => {
      await db.close();
      process.exit(0);
    });
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

module.exports = { app, db };
