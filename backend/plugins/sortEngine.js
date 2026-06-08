// plugins/sortEngine.js
// PTL-based sorting engine with LATE BAG BINDING via bag_mappings

const fp = require("fastify-plugin");
const IORedis = require("ioredis");

module.exports = fp(async function sortEnginePlugin(fastify, opts) {
  const pool = fastify.pg;

  const redis = new IORedis({
    host: process.env.REDIS_HOST || "127.0.0.1",
    port: process.env.REDIS_PORT || 6379,
    maxRetriesPerRequest: null,
  });

  // ---------------------------------------------------
  // INTERNAL STATE
  // ---------------------------------------------------
  let rulesIndex = {};
  let anyFallback = [];
  let activeConfigId = null;

  // rejection_reason → bag_code
  let rejectMap = {};
  const defaultRejectBag = "D099";

  function nk(v) {
    if (v === undefined || v === null) return "ANY";
    const s = String(v).trim();
    return s === "" ? "ANY" : s.toUpperCase();
  }

  // ---------------------------------------------------
  // BUILD RULE INDEX (CN / MOT / CLIENT → PTL)
  // ---------------------------------------------------
  function buildIndex(rows) {
    rulesIndex = {};
    anyFallback = [];

    for (const r of rows) {
      const cn = nk(r.cn);
      const mot = nk(r.mot);
      const client = nk(r.client);

      const entry = {
        cn,
        mot,
        client,
        ptl_id: String(r.ptl_id), // 🔥 PTL ONLY (0036)
        bag_id: r.bag_id,
        raw: r,
      };

      if (cn === "ANY" && mot === "ANY" && client === "ANY") {
        anyFallback.push(entry);
        continue;
      }

      if (!rulesIndex[cn]) rulesIndex[cn] = {};
      if (!rulesIndex[cn][mot]) rulesIndex[cn][mot] = {};
      if (!rulesIndex[cn][mot][client]) rulesIndex[cn][mot][client] = [];

      rulesIndex[cn][mot][client].push(entry);
    }
  }

  // ---------------------------------------------------
  // LOAD RULES FOR CONFIG
  // ---------------------------------------------------
  async function loadRowsForConfig(cfgId) {
    const q = `
    SELECT 
      br.id AS br_id,
      br.config_id,
      br.bag_id,
      br.cn,
      br.cn_branch_code,
      br.client,
      br.mot,
      br.ptl_id
    FROM bag_rules br
    WHERE br.config_id = $1
  `;
    const res = await pool.query(q, [cfgId]);
    return res.rows;
  }

  // ---------------------------------------------------
  // LOAD REJECT BAG MAP
  // ---------------------------------------------------
  async function loadRejectBags() {
    const q = `
      SELECT bag_code, rejection_codes
      FROM bag_mappings
      WHERE type = 'REJECTED'
    `;
    const res = await pool.query(q);

    rejectMap = {};

    for (const r of res.rows) {
      if (Array.isArray(r.rejection_codes)) {
        for (const code of r.rejection_codes) {
          rejectMap[String(code).toUpperCase()] = r.bag_code;
        }
      }
    }

    // console.log("🔁 Reject Map Loaded:", rejectMap);
  }

  function rejectBag(reason) {
    const key = String(reason || "").toUpperCase();
    return rejectMap[key] || defaultRejectBag;
  }

  // ---------------------------------------------------
  // RELOAD RULES (ACTIVE CONFIG ONLY)
  // ---------------------------------------------------
  async function reloadRules() {
    try {
      const cfg = await pool.query(`
        SELECT id
        FROM sorter_configs
        WHERE type='PTL' AND is_active = TRUE
        LIMIT 1
      `);

      if (cfg.rows.length === 0) {
        activeConfigId = null;
        rulesIndex = {};
        anyFallback = [];
        rejectMap = {};
        console.log("🔴 No active PTL config");
        return;
      }

      const cfgId = cfg.rows[0].id;

      if (activeConfigId !== cfgId) {
        // console.log(`🔄 Loading rules for config ${cfgId}`);
      }

      await loadRejectBags();
      const rows = await loadRowsForConfig(cfgId);
      buildIndex(rows);

      activeConfigId = cfgId;
      // console.log(`✅ Loaded ${rows.length} rules for config ${cfgId}`);
    } catch (err) {
      console.error("❌ reloadRules failed:", err);
      activeConfigId = null;
      rulesIndex = {};
      anyFallback = [];
      rejectMap = {};
    }
  }

  function isActive() {
    return !!activeConfigId;
  }

  // ---------------------------------------------------
  // MATCH HELPERS
  // ---------------------------------------------------
  function findBest(cnKey, motKey, clientKey) {
    const combos = [
      [cnKey, motKey, clientKey],
      [cnKey, motKey, "ANY"],
      [cnKey, "ANY", clientKey],
      [cnKey, "ANY", "ANY"],
    ];

    for (const [c, m, cl] of combos) {
      const arr = rulesIndex[c]?.[m]?.[cl];
      if (arr?.length) return arr[0];
    }
    return null;
  }

  // ---------------------------------------------------
  // MAIN SORT RESOLVER
  // ---------------------------------------------------
  async function resolveShipment(payload) {
    const wbn = payload?.wbn || null;

    // DNF (no barcode)
    if (!wbn) {
      const bag = rejectBag("DNF");
      return { wbn: null, ptl_id: bag, bag_code: bag,  status: "REJECT", reason: "DNF", source: "DB Fetch" };
    }

    if (!isActive()) {
      return { wbn, bag_code: null, ptl_id: null, status: "ERROR", reason: "NO_ACTIVE_CONFIG" };
    }

    // REJECTION CONDITIONS
    if (payload.expected === false) return reject("UNX");
    if (payload.xray && !payload.xraycs && payload.mot === 'E') return reject("HV");
    if (payload.rej === true) return reject("REJ");
    if (payload.nsz === true) return reject("NSZ");
    if (payload.ar === true && payload.mot === 'E') return reject("AR");

    function reject(reason) {
      const bag = rejectBag(reason);
      return { wbn, ptl_id: bag, bag_code: bag, status: "REJECT", reason, source: "DB Fetch" };
    }

    // DESTINATION
    const st = String(payload.st || "").toUpperCase();
    const dest = (st === "RT" || st === "PU") ? payload.rcn : payload.cn;

    const cnKey = nk(dest);
    const motKey = nk(payload.mot);
    const clientKey = nk(payload.cl || payload.client);

    let matched =
      findBest(cnKey, motKey, clientKey) ||
      findBest(cnKey, motKey, "ANY") ||
      findBest(cnKey, "ANY", "ANY") ||
      anyFallback[0];

    if (!matched) return reject("LMM");

    // ---------------------------------------------------
    // 🔥 LATE BINDING: PTL → FINAL BAG
    // ---------------------------------------------------
    const ptlId = String(matched.ptl_id || "");

    if (!ptlId || /^D\d+/i.test(ptlId)) {
      throw new Error(`INVALID PTL VALUE DETECTED: ${ptlId}`);
    }

    const mapRes = await pool.query(
      `SELECT bag_code FROM bag_mappings WHERE type='REGULAR' AND ptl_id=$1 LIMIT 1`,
      [ptlId]
    );

    const finalBag =
      mapRes.rows.length > 0 ? mapRes.rows[0].bag_code : defaultRejectBag;

    // TEMP fallback
    // const finalBag = matched.raw?.bag_code;

    return {
      wbn,
      ptl_id: ptlId,          // 0036
      bag_code: finalBag,     // D050
      status: "SORTED",
      reason: null,
      source: "DB Fetch",
      matchedRule: matched.raw,
    };
  }

  // ---------------------------------------------------
  // DECORATOR
  // ---------------------------------------------------
  fastify.decorate("sorter", {
    reloadRules,
    resolveShipment,
    isActive,
    rejectBag,
    _debug: {
      rulesIndex: () => rulesIndex,
      rejectMap: () => rejectMap,
      anyFallback: () => anyFallback,
    },
  });

  await reloadRules();

  const REFRESH = Number(process.env.SORTER_RULES_REFRESH_SECS || 10);
  setInterval(() => reloadRules().catch(() => { }), REFRESH * 1000);
});
