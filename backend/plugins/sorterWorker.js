// plugins/sorterWorker.js
const { Worker } = require("bullmq");
const IORedis = require("ioredis");
const { Pool } = require("pg");
require("dotenv").config();

// 📌 Datatype schema for payload
const payloadSchema = {
  wbn: "string",
  oid: "string",
  ndc: "string",
  pt: "string",
  ss: "string",
  sl: "string",
  st: "string",
  cl: "string",
  ar: "boolean",
  mot: "string",
  xray: "boolean",
  xraycs: "boolean",
  zn: "string",
  cn: "string",
  rcn: "string",
  pdd: "string",
  rpdd: "string",
  adf_pin: "string",
  adf_rpin: "string",
  pin: "number",
  rpin: "number",
  cwh: "string",
  adf_loc: "string",
  adf_rloc: "string",
  city: "string",
  rcity: "string",
  adf_city: "string",
  adf_rcity: "string",
  pdt: "string",
  incoming_trip: "boolean",
  chute_id: "string",
  expected: "boolean", // optional
  pri: "boolean",
  offload: "boolean"
};

// 📌 Fast validation function
function validatePayload(item, schema) {
  for (const key in schema) {
    const expectedType = schema[key];

    // optional key
    if (!(key in item)) continue;

    const actualType = typeof item[key];

    if (expectedType === "string" && item[key] === "") continue;

    if (actualType !== expectedType) {
      return {
        valid: false,
        error: `Invalid datatype for ${key}: expected ${expectedType}, got ${actualType}`
      };
    }
  }

  return { valid: true };
}

async function createPostgresPool() {
  const pool = new Pool({
    host: process.env.PG_HOST,
    port: process.env.PG_PORT,
    user: process.env.PG_USER,
    password: process.env.PG_PASSWORD,
    database: process.env.PG_DB,
  });

  await pool.query("SELECT 1");
  return pool;
}

const sorterWorkerPlugin = async function () {
  const pool = await createPostgresPool();
  const redis = new IORedis({
    host: process.env.REDIS_HOST,
    port: process.env.REDIS_PORT,
    maxRetriesPerRequest: null,
  });

  new Worker(
    "sorterQueue",
    async (job) => {
      const items = job.data;
      if (!Array.isArray(items)) return;

      const client = await pool.connect();

      try {
        for (const item of items) {
          // 1️⃣ Validate datatype
          const result = validatePayload(item, payloadSchema);

          if (!result.valid) {
            console.log(`❌ Invalid payload for WBN ${item.wbn}: ${result.error}`);

            // 2️⃣ Insert into error table
            await client.query(
              `INSERT INTO sorted_payload_errors (wbn, payload, error, created_at)
               VALUES ($1, $2, $3, NOW())`,
              [item.wbn || null, item, result.error]
            );

            continue; // process next
          }

          // 3️⃣ Save into main table
          await client.query(
            `INSERT INTO sorted_payloads (wbn, payload, updated_at)
             VALUES ($1, $2, NOW())
             ON CONFLICT (wbn) DO UPDATE SET
                payload = EXCLUDED.payload,
                updated_at = NOW()`,
            [item.wbn, item]
          );

          // 4️⃣ Update Redis cache
          await redis.setex(`payload:${item.wbn}`, 3600, JSON.stringify(item));
        }

        console.log(`🟢 Batch processed: ${items.length} payloads`);
      } catch (err) {
        console.error("❌ sorterWorker batch failure:", err);
      } finally {
        client.release();
      }
    },
    {
      connection: new IORedis({
        host: process.env.REDIS_HOST,
        port: process.env.REDIS_PORT,
        maxRetriesPerRequest: null,
      }),
      concurrency: 12 // ⚡ increase speed
    }
  );
};

module.exports = sorterWorkerPlugin;
