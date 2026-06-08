// routes/bagMappings.js

const allowedTypes = ["REGULAR", "REJECTED"];
const allowedRejectionCodes = [
  "DBO", "IBO", "MSE", "NDIM_UD", "NDIM_OD",
  "UK", "MR", "DNF", "UNX", "HV",
  "REJ", "NSZ", "AR", "LMM", "DUP"
];

function isValidBagCode(code) {
  return /^D\d{3}$/.test(code) || /^R\d{3}$/.test(code);
}

function sanitizePtlId(ptlId) {
  if (ptlId == null) return null;
  return String(ptlId).trim();
}

async function bagMappingsRoutes(fastify, opts) {
  const pool = fastify.pg;

  // ----------------------------------------------------
  // GET all mappings
  // ----------------------------------------------------
  fastify.get("/bag-mappings", async (req, reply) => {
    const { page = 1, limit = 100 } = req.query;
    const pageNum = Math.max(parseInt(page, 10) || 1, 1);
    const limitNum = Math.max(Math.min(parseInt(limit, 10) || 100, 500), 1);
    const offset = (pageNum - 1) * limitNum;

    const countRes = await pool.query(`SELECT count(*)::int AS total FROM bag_mappings`);
    const total = countRes.rows[0].total;

    const { rows } = await pool.query(
      `
      SELECT id, bag_code, type, ptl_id, rejection_codes, updated_at
      FROM bag_mappings
      ORDER BY updated_at DESC, id DESC
      LIMIT $1 OFFSET $2
      `,
      [limitNum, offset]
    );

    return reply.send({
      success: true,
      page: pageNum,
      limit: limitNum,
      total,
      rows
    });
  });

  // ----------------------------------------------------
  // POST create new mapping
  // ----------------------------------------------------
  fastify.post("/bag-mappings", async (req, reply) => {
    const { bag_code, type, ptl_id, rejection_codes } = req.body || {};

    // Bag code validation
    if (!bag_code || !isValidBagCode(bag_code)) {
      return reply.code(400).send({ success: false, error: "Invalid bag_code. Expected D001.." });
    }

    const bagCode = bag_code.toUpperCase();
    const t = String(type || "").toUpperCase();

    if (!allowedTypes.includes(t)) {
      return reply.code(400).send({ success: false, error: "Invalid type. Must be REGULAR or REJECTED." });
    }

    // Check if bag_code already exists with ANY type
    const exists = await pool.query(
      `SELECT id, type FROM bag_mappings WHERE bag_code=$1`,
      [bagCode]
    );
    if (exists.rows.length > 0) {
      return reply.code(400).send({
        success: false,
        error: `Bag ${bagCode} is already configured as ${exists.rows[0].type}.`
      });
    }

    // Prepare values
    let finalPtlId = null;
    let finalRejCodes = null;

    if (t === "REGULAR") {
      finalPtlId = sanitizePtlId(ptl_id);
      if (!finalPtlId) {
        return reply.code(400).send({ success: false, error: "ptl_id is required for REGULAR type." });
      }
      if (!/^\d+$/.test(finalPtlId)) {
        return reply.code(400).send({ success: false, error: "ptl_id must be numeric." });
      }

      // ptl_id must be unique among REGULAR bags
      const ptlExists = await pool.query(
        `SELECT bag_code FROM bag_mappings WHERE type='REGULAR' AND ptl_id=$1`,
        [finalPtlId]
      );
      if (ptlExists.rows.length > 0) {
        return reply.code(400).send({
          success: false,
          error: `PTL_ID ${finalPtlId} is already assigned to bag ${ptlExists.rows[0].bag_code}.`
        });
      }
    }

    if (t === "REJECTED") {
      if (!Array.isArray(rejection_codes) || rejection_codes.length === 0) {
        return reply.code(400).send({ success: false, error: "REJECTED type requires rejection_codes." });
      }

      const cleanCodes = rejection_codes
        .map(c => String(c).toUpperCase().trim())
        .filter(Boolean);

      // Validate allowed codes
      for (const c of cleanCodes) {
        if (!allowedRejectionCodes.includes(c)) {
          return reply.code(400).send({ success: false, error: `Invalid rejection code: ${c}` });
        }
      }

      // Ensure these codes are unused anywhere else
      const conflict = await pool.query(
        `
        SELECT bag_code, rejection_codes
        FROM bag_mappings
        WHERE type='REJECTED'
          AND rejection_codes && $1::text[]
        `,
        [cleanCodes]
      );

      if (conflict.rows.length > 0) {
        return reply.code(400).send({
          success: false,
          error: `Rejection code(s) ${cleanCodes.join(", ")} already used by bag ${conflict.rows[0].bag_code}.`
        });
      }

      finalRejCodes = cleanCodes;
    }

    // Insert
    try {
      const { rows } = await pool.query(
        `
        INSERT INTO bag_mappings (bag_code, type, ptl_id, rejection_codes, updated_at)
        VALUES ($1,$2,$3,$4,NOW())
        RETURNING *
        `,
        [bagCode, t, finalPtlId, finalRejCodes]
      );

      return reply.code(201).send({ success: true, row: rows[0] });
    } catch (err) {
      fastify.log.error("bag-mappings POST error:", err);
      return reply.code(500).send({ success: false, error: err.message });
    }
  });

  // ----------------------------------------------------
  // PUT update mapping (STRICT RULES)
  // ----------------------------------------------------
  fastify.put("/bag-mappings/:id", async (req, reply) => {
    const id = Number(req.params.id);
    if (!id) return reply.code(400).send({ success: false, error: "Invalid id." });

    const { bag_code, type, ptl_id, rejection_codes } = req.body || {};

    // Load existing row
    const current = await pool.query(
      `SELECT * FROM bag_mappings WHERE id=$1`,
      [id]
    );
    if (current.rows.length === 0) {
      return reply.code(404).send({ success: false, error: "Row not found." });
    }

    const row = current.rows[0];
    // ❌ BLOCK EDIT IF BAG HAS PARCELS
    if (row.wbns && row.wbns.length > 0) {
      return reply.code(409).send({
        success: false,
        error: `Cannot edit bag ${row.bag_code}. It currently contains ${row.wbns.length} parcel(s).`
      });
    }

    // bag_code cannot change
    if (row.bag_code !== bag_code.toUpperCase()) {
      return reply.code(400).send({
        success: false,
        error: "bag_code cannot be changed once created."
      });
    }

    // type cannot change
    const newType = String(type || "").toUpperCase();
    if (row.type !== newType) {
      return reply.code(400).send({
        success: false,
        error: "type cannot be changed for an existing bag."
      });
    }

    let finalPtlId = null;
    let finalRejCodes = null;

    // REGULAR update
    if (row.type === "REGULAR") {
      finalPtlId = sanitizePtlId(ptl_id);
      if (!finalPtlId) {
        return reply.code(400).send({
          success: false,
          error: "ptl_id is required for REGULAR type."
        });
      }
      if (!/^\d+$/.test(finalPtlId)) {
        return reply.code(400).send({
          success: false,
          error: "ptl_id must be numeric."
        });
      }

      // Unique PTL validation (excluding this ID)
      const ptlExists = await pool.query(
        `
        SELECT bag_code FROM bag_mappings
        WHERE type='REGULAR' AND ptl_id=$1 AND id <> $2
        `,
        [finalPtlId, id]
      );
      if (ptlExists.rows.length > 0) {
        return reply.code(400).send({
          success: false,
          error: `PTL_ID ${finalPtlId} already used by bag ${ptlExists.rows[0].bag_code}.`
        });
      }
    }

    // REJECTED update
    if (row.type === "REJECTED") {
      if (!Array.isArray(rejection_codes) || rejection_codes.length === 0) {
        return reply.code(400).send({
          success: false,
          error: "rejection_codes required for REJECTED type."
        });
      }

      const cleanCodes = rejection_codes
        .map(c => String(c).toUpperCase().trim())
        .filter(Boolean);

      // Validate codes
      for (const c of cleanCodes) {
        if (!allowedRejectionCodes.includes(c)) {
          return reply.code(400).send({
            success: false,
            error: `Invalid rejection code: ${c}`
          });
        }
      }

      // Ensure unique globally (excluding this row)
      const conflict = await pool.query(
        `
        SELECT bag_code FROM bag_mappings
        WHERE type='REJECTED'
          AND id <> $2
          AND rejection_codes && $1::text[]
        `,
        [cleanCodes, id]
      );

      if (conflict.rows.length > 0) {
        return reply.code(400).send({
          success: false,
          error: `Rejection code(s) ${cleanCodes.join(", ")} already used by bag ${conflict.rows[0].bag_code}.`
        });
      }

      finalRejCodes = cleanCodes;
    }

    // Update row
    try {
      const { rows } = await pool.query(
        `
        UPDATE bag_mappings
        SET ptl_id=$1, rejection_codes=$2, updated_at=NOW()
        WHERE id=$3
        RETURNING *
        `,
        [finalPtlId, finalRejCodes, id]
      );

      return reply.send({ success: true, row: rows[0] });
    } catch (err) {
      fastify.log.error("bag-mappings PUT error:", err);
      return reply.code(500).send({ success: false, error: err.message });
    }
  });

  // ----------------------------------------------------
  // DELETE mapping
  // ----------------------------------------------------
  // fastify.delete("/bag-mappings/:id", async (req, reply) => {
  //   const id = Number(req.params.id);
  //   if (!id) return reply.code(400).send({ success: false, error: "Invalid id." });

  //   try {
  //     const res = await pool.query(`DELETE FROM bag_mappings WHERE id=$1`, [id]);
  //     if (res.rowCount === 0) {
  //       return reply.code(404).send({ success: false, error: "Row not found." });
  //     }
  //     return reply.send({ success: true });
  //   } catch (err) {
  //     fastify.log.error("bag-mappings DELETE error:", err);
  //     return reply.code(500).send({ success: false, error: err.message });
  //   }
  // });

  fastify.delete("/bag-mappings/:id", async (req, reply) => {
    const id = Number(req.params.id);
    if (!id) {
      return reply.code(400).send({ success: false, error: "Invalid id." });
    }

    // 1️⃣ Load bag mapping
    const bm = await pool.query(
      `SELECT bag_code, wbns FROM bag_mappings WHERE id=$1`,
      [id]
    );

    if (bm.rows.length === 0) {
      return reply.code(404).send({ success: false, error: "Bag not found." });
    }

    const { bag_code, wbns } = bm.rows[0];

    // ❌ BLOCK DELETE IF PARCELS EXIST
    if (wbns && wbns.length > 0) {
      return reply.code(409).send({
        success: false,
        error: `Cannot delete bag ${bag_code}. It contains ${wbns.length} parcel(s).`
      });
    }

    // 2️⃣ BLOCK DELETE IF USED IN ANY CONFIG
    const used = await pool.query(
      `SELECT 1 FROM bags WHERE bag_code=$1 LIMIT 1`,
      [bag_code]
    );

    if (used.rowCount > 0) {
      return reply.code(409).send({
        success: false,
        error: `Cannot delete bag ${bag_code}. It is used in one or more configurations.`
      });
    }

    // 3️⃣ SAFE TO DELETE
    await pool.query(`DELETE FROM bag_mappings WHERE id=$1`, [id]);

    return reply.send({ success: true });
  });


  // GET WBN list for a specific bag_code
  fastify.get("/bag-mappings/bag-wbns/:bag_code", async (req, reply) => {
    try {
      const bagCode = String(req.params.bag_code || "").toUpperCase();

      if (!/^D\d{3}$/.test(bagCode)) {
        return reply.code(400).send({
          success: false,
          error: "Invalid bag_code format. Expected: D001, D050, D099"
        });
      }

      const { rows } = await fastify.pg.query(
        `
      SELECT 
        id,
        bag_code,
        type,
        ptl_id,
        rejection_codes,
        COALESCE(wbns, '{}') AS wbns,
        updated_at
      FROM bag_mappings
      WHERE bag_code = $1
      LIMIT 1
      `,
        [bagCode]
      );

      if (rows.length === 0) {
        return reply.code(404).send({
          success: false,
          error: `Bag ${bagCode} not found`
        });
      }

      return reply.send({
        success: true,
        bag: {
          id: rows[0].id,
          bag_code: rows[0].bag_code,
          type: rows[0].type,
          ptl_id: rows[0].ptl_id,
          rejection_codes: rows[0].rejection_codes,
          wbns: rows[0].wbns,
          updated_at: rows[0].updated_at
        }
      });

    } catch (err) {
      fastify.log.error("GET /bag-wbns/:bag_code error:", err);
      return reply.code(500).send({
        success: false,
        error: err.message
      });
    }
  });

  // REMOVE WBN from a bag
  fastify.post("/bag-mappings/remove-wbn", async (req, reply) => {
    try {
      const { bag_code, wbn } = req.body || {};

      if (!bag_code || !/^D\d{3}$/.test(bag_code)) {
        return reply.code(400).send({ success: false, error: "Invalid bag_code" });
      }
      if (!wbn) {
        return reply.code(400).send({ success: false, error: "WBN is required" });
      }

      // Check bag exists
      const res = await fastify.pg.query(
        `SELECT wbns FROM bag_mappings WHERE bag_code=$1 LIMIT 1`,
        [bag_code]
      );

      if (res.rows.length === 0) {
        return reply.code(404).send({ success: false, error: "Bag not found" });
      }

      const wbns = res.rows[0].wbns || [];
      if (!wbns.includes(wbn)) {
        return reply.code(400).send({
          success: false,
          error: `WBN ${wbn} not found inside bag ${bag_code}`,
        });
      }

      // Remove WBN
      const updated = wbns.filter((x) => x !== wbn);

      await fastify.pg.query(
        `UPDATE bag_mappings SET wbns=$1, updated_at=NOW() WHERE bag_code=$2`,
        [updated, bag_code]
      );

      return reply.send({
        success: true,
        message: `WBN ${wbn} removed from ${bag_code}`,
      });
    } catch (err) {
      fastify.log.error(err);
      return reply.code(500).send({ success: false, error: err.message });
    }
  });

  fastify.post("/bag-mappings/add-wbn", async (req, reply) => {
    const { bag_code, wbn } = req.body || {};

    if (!bag_code || !/^D\d{3}$/.test(bag_code)) {
      return reply.code(400).send({ error: "Invalid bag code" });
    }

    if (!wbn) {
      return reply.code(400).send({ error: "Invalid WBN" });
    }

    const res = await fastify.pg.query(
      `UPDATE bag_mappings
     SET wbns = array_append(wbns, $1), updated_at = NOW()
     WHERE bag_code=$2
     RETURNING wbns`,
      [wbn, bag_code]
    );

    if (res.rowCount === 0) {
      return reply.code(404).send({ error: "Bag not found" });
    }

    return reply.send({ success: true, message: `Added ${wbn} to bag ${bag_code}` });
  });

  fastify.post("/bag-mappings/clear-wbns", async (req, reply) => {
  const { bag_code } = req.body || {};

  if (!bag_code || !/^D\d{3}$/.test(bag_code)) {
    return reply.code(400).send({
      success: false,
      error: "Invalid bag_code",
    });
  }

  // Check bag exists
  const bm = await fastify.pg.query(
    `SELECT id FROM bag_mappings WHERE bag_code=$1`,
    [bag_code]
  );

  if (bm.rowCount === 0) {
    return reply.code(404).send({
      success: false,
      error: "Bag not found",
    });
  }

  // 1️⃣ Clear bag_mappings.wbns
  await fastify.pg.query(
    `
    UPDATE bag_mappings
    SET wbns='{}', updated_at=NOW()
    WHERE bag_code=$1
    `,
    [bag_code]
  );

  // 2️⃣ Clear bags_wbn table
  await fastify.pg.query(
    `
    UPDATE bags_wbn
    SET wbns='{}',
        first_drop_at=NULL,
        updated_at=NOW()
    WHERE bag_code=$1
    `,
    [bag_code]
  );

  return reply.send({
    success: true,
    message: `Cleared all WBNs for bag ${bag_code}`,
  });
});

fastify.post("/bag-mappings/clear-all-wbns", async (req, reply) => {
  try {

    // 1️⃣ Clear all bag_mappings wbns
    await fastify.pg.query(`
      UPDATE bag_mappings
      SET wbns = '{}',
          updated_at = NOW()
    `);

    // 2️⃣ Clear all bags_wbn
    await fastify.pg.query(`
      UPDATE bags_wbn
      SET wbns = '{}',
          first_drop_at = NULL,
          updated_at = NOW()
    `);

    return reply.send({
      success: true,
      message: "All bags cleared successfully"
    });

  } catch (err) {
    fastify.log.error("CLEAR ALL BAGS ERROR:", err);
    return reply.code(500).send({
      success: false,
      error: err.message
    });
  }
});


}



module.exports = bagMappingsRoutes;
