const cron = require("node-cron");
const moment = require("moment-timezone");
const axios = require("axios");
const { Pool } = require("pg");
require("dotenv").config();

const pool = new Pool({
  host: process.env.PG_HOST,
  user: process.env.PG_USER,
  port: process.env.PG_PORT,
  password: process.env.PG_PASSWORD,
  database: process.env.PG_DB,
});

async function getActiveConfigId() {
  const res = await pool.query(`
    SELECT id
    FROM sorter_configs
    WHERE type = 'PTL'
      AND is_active = true
    LIMIT 1;
  `);

  return res.rows[0]?.id || null;
}

async function runCutoffCheck() {
  try {
    const configId = await getActiveConfigId();
    if (!configId) return;

    const now = moment().tz("Asia/Kolkata");
    const hhmm = now.format("HH:mm");

    const res = await pool.query(
      `SELECT bag_code, cutoff_times FROM bags WHERE config_id = $1`,
      [configId]
    );

    const payload = {};

    for (const row of res.rows) {
      if (
        Array.isArray(row.cutoff_times) &&
        row.cutoff_times.includes(hhmm)
      ) {
        payload[row.bag_code] = "1";
      }
    }

    if (!Object.keys(payload).length) return;

    await axios.post(
      process.env.NODE_RED_CUTOFF_API,
      payload,
      { timeout: 3000 }
    );

    console.log("Cutoff Sent:", payload);

  } catch (err) {
    console.error("cutoff worker err:", err.message);
  }
}

// run every minute
cron.schedule("* * * * *", runCutoffCheck, {
  timezone: "Asia/Kolkata",
});
