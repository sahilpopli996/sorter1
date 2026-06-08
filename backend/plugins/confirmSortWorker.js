// plugins/confirmSortWorker.js
const fp = require("fastify-plugin");
const { Worker } = require("bullmq");
const IORedis = require("ioredis");

module.exports = fp(async function confirmSortWorkerPlugin(fastify, opts) {
  const connection = new IORedis({
    host: process.env.REDIS_HOST || "127.0.0.1",
    port: process.env.REDIS_PORT || 6379,
    maxRetriesPerRequest: null,
  });

  new Worker(
    "confirmSortQueue",
    async (job) => {
      const { id, wbn, bag_code, sort, reason, status } = job.data || {};
      const client = await fastify.pg.connect();

      if (!wbn || !bag_code) {
        console.warn("confirmSortQueue: missing wbn or bag_code:", job.data);
        client.release();
        return;
      }

      /** Only accept PLC success packets */
      // if (String(sort).toLowerCase() !== "success") {
      //   console.log("confirmSortQueue: ignored non-success:", job.data);
      //   client.release();
      //   return;
      // }

      try {
        await client.query("BEGIN");

        /***************************************************
         1️⃣ BAGS_WBN TABLE UPSERT
        ***************************************************/
        const insertRes = await client.query(
          `INSERT INTO bags_wbn (bag_code, wbns, first_drop_at, updated_at)
           VALUES ($1, ARRAY[$2], NOW(), NOW())
           ON CONFLICT (bag_code) DO NOTHING`,
          [bag_code, wbn]
        );

        if (insertRes.rowCount === 0) {
          await client.query(
            `UPDATE bags_wbn
             SET wbns = CASE
                   WHEN NOT (wbns @> ARRAY[$2]) THEN wbns || $2
                   ELSE wbns
                 END,
                 updated_at = NOW(),
                 first_drop_at = CASE
                   WHEN first_drop_at IS NULL THEN NOW()
                   ELSE first_drop_at
                 END
             WHERE bag_code = $1`,
            [bag_code, wbn]
          );

          await client.query(
            `UPDATE bag_mappings
             SET wbns = CASE
                   WHEN wbns IS NULL THEN ARRAY[$2::text]
                   WHEN NOT (wbns @> ARRAY[$2::text]) THEN wbns || $2::text
                   ELSE wbns
                 END,
                 updated_at = NOW()
             WHERE bag_code = $1`,
            [bag_code, wbn]
          );
        }

        /***************************************************
         2️⃣ MOVE PAYLOAD (ONLY IF EXISTS)
        ***************************************************/
        const sortedRes = await client.query(
          `SELECT payload FROM sorted_payloads WHERE wbn=$1 LIMIT 1`,
          [wbn]
        );

        if (sortedRes.rows.length > 0) {
  const payload = sortedRes.rows[0].payload;

  /***************************************************
   2.1 MOVE TO success_payloads
  ***************************************************/
  const updRes = await client.query(
    `UPDATE success_payloads
     SET payload=$2, updated_at=NOW()
     WHERE wbn=$1`,
    [wbn, payload]
  );

  if (updRes.rowCount === 0) {
    await client.query(
      `INSERT INTO success_payloads (wbn, payload, updated_at)
       VALUES ($1,$2,NOW())`,
      [wbn, payload]
    );
  }

  /***************************************************
   2.2 UPDATE sorter_audit_log.fetch_payload ✅ NEW
  ***************************************************/
  await client.query(
    `UPDATE sorter_audit_log
     SET fetch_payload = $2,
         updated_at = NOW()
     WHERE wbn = $1`,
    [wbn, payload]
  );

  /***************************************************
   2.3 DELETE FROM sorted_payloads
  ***************************************************/
  await client.query(
    `DELETE FROM sorted_payloads WHERE wbn=$1`,
    [wbn]
  );
} else {
          console.log(
            `confirmSortQueue: REJECT parcel, no payload move for WBN ${wbn}`
          );
        }

        /***************************************************
         3️⃣ UPDATE primary_bin_data (ALWAYS)
        ***************************************************/
        await client.query(
          `
          UPDATE primary_bin_data
          SET
            final_bag = $1,
            sort = $2,
            reason = $3,
            sorttime = NOW()
          WHERE wbn = $4
          `,
          [
            bag_code,        // final bag from PLC
            status,            // success
            reason || null,  // NDIM / IBO / etc
            wbn,
          ]
        );

        await client.query("COMMIT");

        console.log(
          `confirmSortQueue: updated primary_bin_data for WBN=${wbn}, bag=${bag_code}`
        );
      } catch (err) {
        await client.query("ROLLBACK");
        console.error("confirmSort worker error:", err);
        throw err;
      } finally {
        client.release();
      }
    },
    {
      connection,
      concurrency: Number(process.env.CONFIRM_SORT_WORKER_CONC || 5),
    }
  );

  console.log("⚙ confirmSortWorker started");
});
