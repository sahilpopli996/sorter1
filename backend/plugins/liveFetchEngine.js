// plugins/liveFetchEngine.js
const fp = require("fastify-plugin");
const fetch = require("node-fetch");

// ---------------------------------------------------
// SETTINGS CACHE
// ---------------------------------------------------
let cachedSettings = null;
let lastSettingsLoad = 0;
const SETTINGS_REFRESH_MS = 5 * 60 * 1000; // 5 minutes

module.exports = fp(async function liveFetchEngine(fastify) {
  const pool = fastify.pg;

  // ---------------------------------------------------
  // LOAD SETTINGS (CACHED)
  // ---------------------------------------------------
  async function loadSettingsCached(force = false) {
    const now = Date.now();

    if (!force && cachedSettings && now - lastSettingsLoad < SETTINGS_REFRESH_MS) {
      return cachedSettings;
    }

    const res = await pool.query(`SELECT * FROM settings WHERE id = 1`);
    if (!res.rows.length) {
      throw new Error("Settings row not found");
    }

    cachedSettings = res.rows[0];
    lastSettingsLoad = now;

    fastify.log.info("⚙ Settings cache refreshed");
    return cachedSettings;
  }

  // ---------------------------------------------------
  // NORMALIZE BOX
  // - cm → mm
  // - weight → grams
  // - STRICT completeness check
  // ---------------------------------------------------
  function normalizeBox(box) {
    const toNum = (v) => {
      if (v === undefined || v === null) return null;
      if (String(v).trim() === "") return null;

      const n = Number(v);
      return Number.isFinite(n) ? n : null;
    };

    const l  = toNum(box.length);
    const w  = toNum(box.width);
    const h  = toNum(box.height);
    const wt = toNum(box.weight);

    // 🚨 If ANY missing → NDIM
    if (l == null || w == null || h == null || wt == null) {
      return { incomplete: true };
    }

    return {
      incomplete: false,
      length_mm: Math.round(l * 10),
      width_mm: Math.round(w * 10),
      height_mm: Math.round(h * 10),
      weight_g: Math.round(wt),
    };
  }

  // ---------------------------------------------------
  // VALIDATE BOX LIMITS
  // ---------------------------------------------------
  function num(v) {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }

  function validateBoxLimits(boxMM, settings) {
    const minL  = num(settings.box_length_min);
    const maxL  = num(settings.box_length_max);
    const minW  = num(settings.box_width_min);
    const maxW  = num(settings.box_width_max);
    const minH  = num(settings.box_height_min);
    const maxH  = num(settings.box_height_max);
    const minWt = num(settings.box_weight_min);
    const maxWt = num(settings.box_weight_max);

    // BELOW MIN
    if (
      (minL  != null && boxMM.length_mm < minL) ||
      (minW  != null && boxMM.width_mm  < minW) ||
      (minH  != null && boxMM.height_mm < minH) ||
      (minWt != null && boxMM.weight_g  < minWt)
    ) {
      return "NDIM_UD";
    }

    // ABOVE MAX
    if (
      (maxL  != null && boxMM.length_mm > maxL) ||
      (maxW  != null && boxMM.width_mm  > maxW) ||
      (maxH  != null && boxMM.height_mm > maxH) ||
      (maxWt != null && boxMM.weight_g  > maxWt)
    ) {
      return "NDIM_OD";
    }

    return null;
  }

  // ---------------------------------------------------
  // REJECT HELPER
  // ---------------------------------------------------
  function reject(reason, wbn = null) {
    const bag = fastify.sorter.rejectBag(reason);
    return {
      wbn,
      bag_code: bag,
      ptl_id: bag,
      status: "REJECT",
      reason,
    };
  }

  // ---------------------------------------------------
  // MAIN RESOLVER
  // ---------------------------------------------------
  async function resolveShipmentFromBox(box) {
    const rawWbn = box?.wbn;

    // 0️⃣ TRUE DNF
    if (!rawWbn) {
      return reject("DNF", null);
    }

    const rawWbns = rawWbn
      .split(",")
      .map((w) => w.trim())
      .filter(Boolean);

    if (!rawWbns.length) {
      return reject("DNF", null);
    }

    // 1️⃣ REGEX VALIDATION (IBO)
    const validWbns = [];
    for (const wbn of rawWbns) {
      if (!fastify.regexCache.validateWbn(wbn)) {
        return reject("IBO", wbn);
      }
      validWbns.push(wbn);
    }

    if (!validWbns.length) {
      return reject("IBO", rawWbn);
    }

    // 2️⃣ LOAD SETTINGS
    const settings = await loadSettingsCached();

    // 3️⃣ NORMALIZE + NDIM CHECK
    const boxMM = normalizeBox(box);

    if (boxMM.incomplete) {
      fastify.log.warn({ box }, "❌ Incomplete dimensions");
      return reject("NDIM", rawWbn);
    }

    // 4️⃣ LIMIT VALIDATION
    const dimReject = validateBoxLimits(boxMM, settings);
    if (dimReject) {
      return reject(dimReject, rawWbn);
    }

    // 5️⃣ CALL DELHIVERY SEARCH API
    const url =
      `https://hq.delhivery.com/api/p/search` +
      `?wbns=${validWbns.join(",")}` +
      `&expected=Faridabad_MathuraRoad_GW (Haryana)`;

    let body;
    try {
      const res = await fetch(url, {
        method: "GET",
        headers: {
          Authorization: `Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJ1c2VybmFtZSI6ImtlbmdpYy1wcmltYXJ5LXNvcnRlci1ldmVudCIsInRva2VuX25hbWUiOiJrZW5naWMtcHJpbWFyeS1zb3J0ZXItZXZlbnQiLCJjZW50ZXIiOlsiSU5EMTIyMDAzQUFCIl0sInVzZXJfdHlwZSI6Ik5GIiwiYXBwX2lkIjoxLCJhdWQiOiIuZGVsaGl2ZXJ5LmNvbSIsImZpcnN0X25hbWUiOiJLRU5HSUMtcHJpbWFyeS1zb3J0ZXItZXZlbnQiLCJzdWIiOiJ1bXM6OnVzZXI6OmM0OTk3MDE0LTkwYzAtMTFlZC1iOTQxLTAyZjY0ZWY3NWZiNCIsImV4cCI6MTk4ODY5OTMxMywiYXBwX25hbWUiOiJVTVMiLCJhcGlfdmVyc2lvbiI6InYyIn0.0mhtfEDwV0XpXo59loxB62WtWgA92xf07YPmlpS2a1c`,
          Accept: "application/json",
        },
        timeout: 8000,
      });

      body = await res.json();
      fastify.log.info({ body }, "✅ Live Fetch API Response");
    } catch (err) {
      return reject("API_FAIL", rawWbn);
    }

    // 6️⃣ VALIDATE API RESPONSE
    if (!body || body.count === 0 || !Array.isArray(body.result)) {
      return reject("DNF", rawWbn);
    }

    if (body.count > 1) {
      return reject("MSE", rawWbn);
    }

    const item = body.result[0];

    // 7️⃣ STORE API PAYLOAD
    await pool.query(
      `
      INSERT INTO sorted_payloads (wbn, payload, updated_at)
      VALUES ($1, $2, NOW())
      ON CONFLICT (wbn) DO UPDATE SET
        payload = EXCLUDED.payload,
        updated_at = NOW()
      `,
      [item.wbn, item]
    );

    // 8️⃣ NORMALIZE PAYLOAD FOR SORTER
    const normalizedPayload = {
      wbn: item.wbn,
      cn: item.cn,
      rcn: item.rcn,
      st: item.st,
      mot: item.mot,
      cl: item.cl || item.client,
      expected: item.expected,
      ar: item.ar,
      xray: item.xray,
      xraycs: item.xraycs,

      length: box.length,
      width: box.width,
      height: box.height,
      weight: box.weight,
      volume: box.volume,
      realvolume: box.realvolume,
    };

    // 9️⃣ SEND TO SORT ENGINE
    return fastify.sorter.resolveShipment(normalizedPayload);
  }

  // ---------------------------------------------------
  // DECORATOR
  // ---------------------------------------------------
  fastify.decorate("liveFetchEngine", {
    resolveShipmentFromBox,
    reloadSettings: async () => loadSettingsCached(true),
  });

  // Initial settings load
  await loadSettingsCached(true);
});