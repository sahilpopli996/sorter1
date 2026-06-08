// routes/sorterPayloadRoutes.js
const sorterQueue = require("../plugins/queues");
const IORedis = require("ioredis");
require("dotenv").config();

async function sorterPayloadRoutes(fastify, options) {
  const pool = fastify.pg;
  const redis = new IORedis({
    host: process.env.REDIS_HOST || "127.0.0.1",
    port: process.env.REDIS_PORT || 6379,
    maxRetriesPerRequest: null,
  });

  /**
   * 🟢 BULK INGEST ROUTE
   */

  fastify.post("/bulk", async (req, reply) => {
    try {
      const apiKey = req.headers["x-api-key"];
      if (apiKey !== process.env.THIRD_PARTY_KEY) {
        return reply.code(401).send({ message: "Unauthorized" });
      }

      const { data } = req.body;
      if (!Array.isArray(data) || data.length === 0) {
        return reply.code(400).send({ message: "Invalid payload" });
      }

      const invalid = data.filter((x) => !x.wbn);
      if (invalid.length > 0) {
        return reply.code(400).send({
          message: `Missing WBN in ${invalid.length} items`,
        });
      }

      // FIXED ✔
      await fastify.queues.sorterQueue.add("bulkInsert", data);

      return reply.code(202).send({
        message: "successfully",
        total_wbn: data.length,
      });
    } catch (err) {
      fastify.log.error("❌ Bulk ingestion error:", err);
      reply.code(500).send({ message: "Server Error" });
    }
  });

  // 🟢 MANUAL INSERT
  fastify.post("/manual", async (req, reply) => {
    try {
      const payload = req.body;
      if (!payload.wbn) {
        return reply.code(400).send({ message: "WBN required" });
      }

      // FIXED ✔
      await fastify.queues.sorterQueue.add("manualInsert", [payload]);

      reply.code(201).send({ message: "Manual entry queued" });
    } catch (err) {
      fastify.log.error("❌ Manual insert error:", err);
      reply.code(500).send({ message: "Server error" });
    }
  });

  /**
   * 🟢 FETCH ALL
   */

  // 🟢 GET /bulk → Return empty array so browser GET works
fastify.get("/bulk", async (req, reply) => {
  reply.code(200).send([]);
});

  fastify.get("/", async (req, reply) => {
    try {
      const { limit = 500 } = req.query;
      const result = await pool.query(
        `SELECT wbn, payload, created_at, updated_at 
         FROM sorted_payloads 
         ORDER BY updated_at DESC 
         LIMIT $1`,
        [parseInt(limit)]
      );
      reply.code(200).send(result.rows);
    } catch (err) {
      fastify.log.error("❌ Fetch error:", err);
      reply.code(500).send({ message: "Failed to fetch" });
    }
  });

  /**
   * 🟢 FETCH BY WBN with Redis Cache
   */
  fastify.get("/:wbn", async (req, reply) => {
    const { wbn } = req.params;
    if (!wbn) return reply.code(400).send({ message: "WBN required" });

    try {
      const cached = await redis.get(`payload:${wbn}`);
      if (cached) {
        return reply.code(200).send({
          source: "redis",
          payload: JSON.parse(cached),
        });
      }

      const result = await pool.query(
        `SELECT wbn, payload, created_at FROM sorted_payloads WHERE wbn=$1 LIMIT 1`,
        [wbn]
      );

      if (result.rows.length === 0) {
        return reply.code(404).send({ message: "WBN not found" });
      }

      await redis.setex(`payload:${wbn}`, 3600, JSON.stringify(result.rows[0]));
      reply.code(200).send({
        source: "postgres",
        payload: result.rows[0],
      });
    } catch (err) {
      fastify.log.error("❌ Fetch by WBN error:", err);
      reply.code(500).send({ message: "Error fetching payload" });
    }
  });

  /**
   * 🔴 DELETE ALL RECORDS
   */
  fastify.delete("/", async (req, reply) => {
    try {
      await pool.query(`TRUNCATE sorted_payloads RESTART IDENTITY`);
      await redis.flushdb();
      reply.code(200).send({ message: "All records deleted" });
    } catch (err) {
      fastify.log.error("❌ Delete error:", err);
      reply.code(500).send({ message: "Failed to delete records" });
    }
  });
}

module.exports = sorterPayloadRoutes;
