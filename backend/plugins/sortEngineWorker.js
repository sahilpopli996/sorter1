// plugins/sortEngineWorker.js
const fp = require("fastify-plugin");
const { Worker } = require("bullmq");
const IORedis = require("ioredis");

module.exports = fp(async function sortEngineWorkerPlugin(fastify, opts) {
  const connection = new IORedis({
    host: process.env.REDIS_HOST || "127.0.0.1",
    port: process.env.REDIS_PORT || 6379,
    maxRetriesPerRequest: null,
  });

  new Worker(
    "sortEngineQueue",
    async (job) => {
      const pool = fastify.pg;
      const { id, wbn: jobWbn } = job.data;
      const client = await pool.connect();

      try {
        // 0️⃣ Active config check
        if (!fastify.sorter?.isActive()) {
          const out = {
            id,
            wbn: jobWbn,
            bag_code: null,
            ptl_id: null,
            status: "ERROR",
            reason: "NO_ACTIVE_CONFIG",
          };

          await pool.query(
            `INSERT INTO sort_events (wbn, job_id, event_type, details)
             VALUES ($1,$2,$3,$4)`,
            [jobWbn, String(job.id), "NO_ACTIVE_CONFIG", { msg: "No active config" }]
          );

          fastify.broadcastSortResult?.(out);
          return out;
        }

        // 1️⃣ Get payload
        let payload = null;
        try {
          const raw = await connection.get(`payload:${jobWbn}`);
          if (raw) payload = JSON.parse(raw);
        } catch (_) { }

        if (!payload) {
          const res = await client.query(
            `SELECT payload FROM sorted_payloads WHERE wbn=$1 LIMIT 1`,
            [jobWbn]
          );

          if (!res.rows.length) {
            const bag = fastify.sorter.rejectBag("DNF");

            const out = {
              id,
              wbn: jobWbn,
              ptl_id: bag,
              bag_code: bag,
              status: "REJECT",
              reason: "DNF",
              source: "DB Fetch"
            };

            await pool.query(
              `INSERT INTO sort_events (wbn, job_id, event_type, details)
               VALUES ($1,$2,$3,$4)`,
              [jobWbn, String(job.id), "SORT_REJECT", { reason: "DNF" }]
            );

            fastify.broadcastSortResult?.(out);
            return out;
          }

          payload = res.rows[0].payload;
        }

        // 2️⃣ Resolve shipment
        const result = await fastify.sorter.resolveShipment(payload);
        if (!result) throw new Error("resolveShipment returned null");

        const finalWbn = result.wbn ?? jobWbn;

        // 3️⃣ Log event
        await pool.query(
          `INSERT INTO sort_events (wbn, job_id, event_type, details)
           VALUES ($1,$2,$3,$4)`,
          [
            finalWbn,
            String(job.id),
            result.status === "SORTED" ? "SORT_SUCCESS" : "SORT_REJECT",
            { result },
          ]
        );

        // 4️⃣ Cleanup Redis
        try {
          await connection.del(`payload:${jobWbn}`);
        } catch (_) { }

        // 5️⃣ Broadcast result (FIXED)
        const out = {
          id,
          wbn: finalWbn,
          ptl_id: result.ptl_id,     // ✅ keep PTL
          bag_code: result.bag_code, // ✅ keep final bag
          status: result.status,
          reason: result.reason,
          source: result.source
        };

        console.log("📤 SORT RESULT:", out);
        fastify.broadcastSortResult?.(out);
        return out;
      } finally {
        client.release();
      }
    },
    {
      connection,
      concurrency: Number(process.env.SORTER_WORKER_CONC || 8),
    }
  );

  console.log("⚙ sortEngineWorker started");
});
