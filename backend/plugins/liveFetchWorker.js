// plugins/liveFetchWorker.js
const fp = require("fastify-plugin");
const { Worker } = require("bullmq");
const IORedis = require("ioredis");

module.exports = fp(async function liveFetchWorkerPlugin(fastify) {
  const connection = new IORedis({
    host: process.env.REDIS_HOST || "127.0.0.1",
    port: process.env.REDIS_PORT || 6379,
    maxRetriesPerRequest: null,
  });

  new Worker(
    "liveFetchQueue",
    async (job) => {
      const pool = fastify.pg;
      const client = await pool.connect();

      const {
        id,
        wbn: rawWbn,
        length,
        width,
        height,
        weight,
        volume,
        realvolume,
      } = job.data;

      try {
        // --------------------------------------------------
        // 0️⃣ Active config check
        // --------------------------------------------------
        if (!fastify.sorter?.isActive()) {
          const out = {
            id,
            wbn: rawWbn,
            expected_bagcode: null,
            ptl_id: null,
            bag_code: null,
            status: "ERROR",
            reason: "NO_ACTIVE_CONFIG",
            source: "LIVE_FETCH",
          };

          fastify.broadcastSortResult?.(out);
          return out;
        }

        // --------------------------------------------------
        // 1️⃣ Resolve via LiveFetchEngine
        // --------------------------------------------------
        const result = await fastify.liveFetchEngine.resolveShipmentFromBox({
          wbn: rawWbn,
          length,
          width,
          height,
          weight,
          volume,
          realvolume,
        });

        if (!result) {
          throw new Error("liveFetchEngine returned null");
        }

        const finalWbn = result.wbn ?? rawWbn;

        // --------------------------------------------------
        // 2️⃣ Compute EXPECTED BAG
        // --------------------------------------------------
        const expectedBag =
          result.status === "SORTED" || "REJECT" ? result.bag_code : null;

        console.log("🎯 Expected bag:", expectedBag);

        // --------------------------------------------------
        // 3️⃣ Update primary_bin_data
        // --------------------------------------------------
        await pool.query(
          `
          UPDATE primary_bin_data
          SET expected_bag = $1,
          scantime = NOW()
          WHERE wbn = $2
          `,
          [expectedBag, finalWbn]
        );

        // 2️⃣ Log sort event (MATCHING sortEngineWorker)
        await pool.query(
          `
          INSERT INTO sort_events (wbn, job_id, event_type, details)
          VALUES ($1,$2,$3,$4)
          `,
          [
            finalWbn,
            String(job.id),
            result.status === "SORTED" ? "SORT_SUCCESS" : "SORT_REJECT",
            { result, source: "LIVE_FETCH" },
          ]
        );

        // --------------------------------------------------
        // 4️⃣ Build OUTPUT (DO NOT reuse result)
        // --------------------------------------------------
        const out = {
          id,
          wbn: finalWbn,
          ptl_id: result.ptl_id ?? null,
          bag_code: result.bag_code ?? null,
          status: result.status,
          reason: result.reason ?? null,
          source: "LIVE_FETCH",
        };

        // --------------------------------------------------
        // 5️⃣ Broadcast (GUARANTEED)
        // --------------------------------------------------
        console.log("📤 LIVE FETCH BROADCAST:", out);
        fastify.broadcastSortResult?.(out);

        return out;
      } catch (err) {
        console.error("❌ liveFetchWorker error:", err);
        throw err;
      } finally {
        client.release();
      }
    },
    {
      connection,
      concurrency: Number(process.env.LIVE_FETCH_WORKER_CONC || 6),
    }
  );

  console.log("⚙ liveFetchWorker started");
});
