// routes/operatorBagClose.js
const fp = require("fastify-plugin");

async function operatorBagCloseRoutes(fastify, opts) {
  fastify.post("/operator/bag-close", async (req, reply) => {
    const client = await fastify.pg.connect();

    try {
      const { bag_code, seal_number, operatorUser } = req.body || {};

      const finalOperatorUser =
        operatorUser && operatorUser.trim()
          ? operatorUser.trim()
          : "UNKNOWN_OPERATOR";

      // -----------------------------
      // 0) Validate Operator
      // -----------------------------
      const opRes = await client.query(
        `SELECT id FROM operators WHERE username=$1 LIMIT 1`,
        [finalOperatorUser]
      );

      if (!opRes.rows.length) {
        return reply.code(401).send({
          success: false,
          error: "Invalid operator. Please login again.",
        });
      }

      // -----------------------------
      // 1) Validate bag_code
      // -----------------------------
      if (!bag_code || !/^D(0[0-9]{2}|[1-9][0-9]{2})$/.test(bag_code)) {
        return reply.code(400).send({
          success: false,
          error: "Invalid bag code. Expected D001 to D999",
        });
      }

      // -----------------------------
      // 2) Validate seal number basic
      // -----------------------------
      const sealStr = String(seal_number || "").trim();

      if (!sealStr) {
        return reply.code(400).send({
          success: false,
          error: "Bag seal number is required",
        });
      }

      // -----------------------------
      // 3) Regex Validation from Settings
      // -----------------------------
      const settingRes = await client.query(
        `SELECT bagseal_regexes FROM settings LIMIT 1`
      );

      const regexList = settingRes.rows[0]?.bagseal_regexes || [];

      let regexMatched = false;

      for (const r of regexList) {
        try {
          const reg = new RegExp(r);
          if (reg.test(sealStr)) {
            regexMatched = true;
            break;
          }
        } catch (e) {
          fastify.log.error("Invalid seal regex in settings:", r);
        }
      }

      if (!regexMatched) {
        return reply.code(400).send({
          success: false,
          error: "Bag seal number is not correct",
        });
      }

      // -----------------------------
      // 4) Check Seal Already Used
      // -----------------------------
      const usedRes = await client.query(
        `SELECT id FROM bagseal_events WHERE seal_number=$1 LIMIT 1`,
        [sealStr]
      );

      if (usedRes.rows.length) {
        return reply.code(400).send({
          success: false,
          error: "Please try new bag seal number",
        });
      }

      // -----------------------------
      // 5) Validate Bag Sensor
      // -----------------------------
      const chuteId = "btn" + Number(bag_code.replace("D", ""));

      const sensorRes = await client.query(
        `SELECT value FROM bag_sensors WHERE chute_id = $1 LIMIT 1`,
        [chuteId]
      );

      if (!sensorRes.rows.length) {
        return reply.code(400).send({
          success: false,
          error: `Sensor ${chuteId} not found`,
        });
      }

      if (sensorRes.rows[0].value !== 1) {
        return reply.code(400).send({
          success: false,
          error: "This bag is not ready to close",
        });
      }



      // -----------------------------
      // 6) BLOCK REJECTED BAGS
      // -----------------------------
      const bagTypeRes = await client.query(
        `SELECT type FROM bag_mappings WHERE bag_code=$1 LIMIT 1`,
        [bag_code]
      );

      if (!bagTypeRes.rows.length) {
        return reply.code(400).send({
          success: false,
          error: "Bag not mapped",
        });
      }

      if (bagTypeRes.rows[0].type === "REJECTED") {
        await client.query(
          `
          INSERT INTO bag_close_status
            (bag_code, seal_number, operator_user, status, message)
          VALUES ($1,$2,$3,'REJECTED','Rejected bag cannot be closed')
          ON CONFLICT (bag_code)
          DO UPDATE SET status='REJECTED', updated_at=now()
          `,
          [bag_code, sealStr, finalOperatorUser]
        );

        return reply.code(400).send({
          success: false,
          error: "Rejected bag cannot be closed",
        });
      }

      // -----------------------------
      // 7) Ensure Queue Exists
      // -----------------------------
      if (!fastify.queues?.bagSealEventQueue) {
        return reply.code(503).send({
          success: false,
          error: "Bag seal queue unavailable (Redis down)",
        });
      }

      // -----------------------------
      // 8) INSERT INITIATED STATUS
      // -----------------------------
      await client.query(
        `
        INSERT INTO bag_close_status
          (bag_code, seal_number, operator_user, status)
        VALUES ($1,$2,$3,'INITIATED')
        ON CONFLICT (bag_code)
        DO UPDATE SET
          status='INITIATED',
          updated_at=now()
        `,
        [bag_code, sealStr, finalOperatorUser]
      );

      // -----------------------------
      // 9) ENQUEUE JOB
      // -----------------------------
      try {
        await fastify.queues.bagSealEventQueue.add(
          "bag-seal-event",
          {
            bag_code,
            seal_number: sealStr,
            operatorUser: finalOperatorUser,
          },
          {
            attempts: 3,
            backoff: { type: "fixed", delay: 5000 },
          }
        );
      } catch (err) {
        await client.query(
          `
          UPDATE bag_close_status
          SET status='FAILED', message='Redis enqueue failed'
          WHERE bag_code=$1
          `,
          [bag_code]
        );

        return reply.code(503).send({
          success: false,
          error: "Failed to enqueue bag close job (Redis down)",
        });
      }

      // -----------------------------
      // 10) OPERATOR ACK
      // -----------------------------
      return reply.send({
        success: true,
        message: "Bag close initiated successfully",
        bag_code,
      });

    } catch (err) {
      fastify.log.error("POST /operator/bag-close error:", err);
      return reply.code(500).send({
        success: false,
        error: err.message,
      });
    } finally {
      client.release();
    }
  });
}

module.exports = operatorBagCloseRoutes;
