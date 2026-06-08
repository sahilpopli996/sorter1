// config/pg.js
const { Pool } = require("pg");
require("dotenv").config();

const pool = new Pool({
  connectionString: process.env.PG_URI,
  max: 15,
  idleTimeoutMillis: 30000,
});

pool.on("connect", () => console.log("🟢 PostgreSQL config file connected"));
pool.on("error", (err) => console.error("🔴 PostgreSQL config file error", err));

module.exports = pool;
