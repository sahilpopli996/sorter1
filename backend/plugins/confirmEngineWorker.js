// plugins/confirmEngineWorker.js
const fp = require("fastify-plugin");
const { Worker } = require("bullmq");
const IORedis = require("ioredis");

module.exports = fp(async function confirmEngineWorkerPlugin(fastify, opts) {
  const connection = new IORedis({
    host: process.env.REDIS_HOST || "127.0.0.1",
    port: process.env.REDIS_PORT || 6379,
    maxRetriesPerRequest: null,
  });

  const worker = new Worker(
    "confirmEngineQueue",
    async (job) => {
      const { id, wbn, bag_code, status, reason } = job.data;

      const payload = { wbn, bag_code, status, reason };

      try {
        // 🟢 Use Node.js 18+ native fetch
        const res = await fetch(process.env.THIRD_PARTY_CONFIRM_URL, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${process.env.THIRD_PARTY_API_KEY || ""}`,
          },
          body: JSON.stringify(payload),
        });

        if (!res.ok) {
          const txt = await res.text();
          throw new Error(`Confirm API returned ${res.status}: ${txt}`);
        }

        const data = await res.json();

        await fastify.pg.query(
          `INSERT INTO sort_events (wbn, job_id, event_type, details) 
           VALUES ($1, $2, $3, $4)`,
          [wbn, job.id, "CONFIRM_SUCCESS", { response: data }]
        );

        return data;
      } catch (err) {
        // 🔴 API FAILED — log event, then throw
        await fastify.pg.query(
          `INSERT INTO sort_events (wbn, job_id, event_type, details) 
           VALUES ($1, $2, $3, $4)`,
          [wbn, job.id, "CONFIRM_FAIL", { error: String(err.message) }]
        );

        throw err; // allow retry
      }
    },
    {
      connection,
      concurrency: Number(process.env.CONFIRM_WORKER_CONC || 4),
    }
  );

  // 🔥 Handle final failure after retries
  worker.on("failed", async (job, err) => {
    const attempts = job.attemptsMade || 0;
    const maxAttempts =
      job.opts && job.opts.attempts ? job.opts.attempts : 5;

    if (attempts >= maxAttempts) {
      try {
        await fastify.pg.query(
          `INSERT INTO dlq_jobs 
            (queue_name, job_name, job_payload, error_text, failed_at, retry_allowed, retry_count)
           VALUES ($1, $2, $3, $4, NOW(), true, $5)`,
          [
            "confirmEngineQueue",
            job.name || "confirm",
            JSON.stringify(job.data),
            String(err?.message || err),
            attempts,
          ]
        );
      } catch (e) {
        console.log("Failed to write DLQ job for confirm", e);
      }
    }
  });

  console.log("⚙ confirmEngineWorker started");
});
