// routes/bagsOverview.js

/**
 * Bags Overview Routes
 * - Summary for grid + graph
 * - WBNS list for a specific bag
 */

async function bagsOverviewRoutes(fastify, opts) {
  const pool = fastify.pg;

  /**
   * GET /bags/summary
   * Returns WBN count for all bags D001–D065
   */
  fastify.get("/bags/summary", async (req, reply) => {
    try {
      // Generate D001 -> D065
      const allBags = [];
      for (let i = 1; i <= 65; i++) {
        allBags.push(`D${String(i).padStart(3, "0")}`);
      }

      // Fetch counts from bags_wbn (NEW SOURCE)
      const { rows } = await pool.query(`
        SELECT
          bag_code,
          COALESCE(array_length(wbns, 1), 0) AS count
        FROM bags_wbn
        WHERE bag_code ~ '^D\\d{3}$'
      `);

      const map = {};
      for (const r of rows) {
        map[r.bag_code] = Number(r.count) || 0;
      }

      // Normalize: ensure all 65 bags exist
      const result = allBags.map(code => ({
        bag_code: code,
        count: map[code] || 0
      }));

      return reply.send({
        success: true,
        total: result.length,
        bags: result
      });

    } catch (err) {
      fastify.log.error("GET /bags/summary error:", err);
      return reply.code(500).send({
        success: false,
        error: err.message
      });
    }
  });

  /**
   * GET /bags/:bag_code/wbns
   * Returns WBNS list for a single bag (tooltip / modal)
   */
  fastify.get("/bags/:bag_code/wbns", async (req, reply) => {
    try {
      const bagCode = String(req.params.bag_code || "").toUpperCase();

      if (!/^D\d{3}$/.test(bagCode)) {
        return reply.code(400).send({
          success: false,
          error: "Invalid bag_code. Expected format D001–D065"
        });
      }

      // Fetch from bags_wbn (NEW SOURCE)
      const { rows } = await pool.query(
        `
        SELECT
          bag_code,
          COALESCE(wbns, '{}'::text[]) AS wbns,
          first_drop_at,
          updated_at
        FROM bags_wbn
        WHERE bag_code = $1
        LIMIT 1
        `,
        [bagCode]
      );

      // Bag exists but has no runtime entry yet
      if (rows.length === 0) {
        return reply.send({
          success: true,
          bag_code: bagCode,
          wbns: [],
          count: 0,
          first_drop_at: null
        });
      }

      return reply.send({
        success: true,
        bag_code: rows[0].bag_code,
        wbns: rows[0].wbns,
        count: rows[0].wbns.length,
        first_drop_at: rows[0].first_drop_at,
        updated_at: rows[0].updated_at
      });

    } catch (err) {
      fastify.log.error("GET /bags/:bag_code/wbns error:", err);
      return reply.code(500).send({
        success: false,
        error: err.message
      });
    }
  });
}

module.exports = bagsOverviewRoutes;
