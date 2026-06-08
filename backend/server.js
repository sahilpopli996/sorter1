// server.js (Fastify + Kafka + PostgreSQL)
require("dotenv").config();
const path = require("path");
const { Worker } = require("worker_threads");
const fastify = require("fastify")({ logger: false });
const fastifyCors = require("@fastify/cors");
const fastifyStatic = require("@fastify/static");
const { WebSocketServer } = require("ws");
const { Pool } = require("pg");
const fastifyMultipart = require("@fastify/multipart");
const fastifyRedis = require("@fastify/redis");

// Folder where DWS machine saves images
const dwsImageDir = "D:\\Images"; // <-- change to your actual folder


// ===== Multipart must come BEFORE file upload routes =====
fastify.register(require("@fastify/multipart"), {
  limits: {
    fileSize: 50 * 1024 * 1024 // 50MB
  }
});


fastify.register(fastifyRedis, {
  host: process.env.REDIS_HOST || "127.0.0.1",
  port: process.env.REDIS_PORT || 6379,
});

// ===== Register Queue + Worker =====
fastify.register(require("./plugins/queues"));

// rule loader
fastify.register(require("./plugins/sortEngine"));

// workers
fastify.register(require("./plugins/sortEngineWorker"));
fastify.register(require("./plugins/confirmEngineWorker"));
fastify.register(require("./plugins/ptl-config-worker"));
fastify.register(require("./plugins/sorterWorker"));
fastify.register(require("./plugins/confirmSortWorker"));
fastify.register(require("./plugins/bagSealEventWorker"));
fastify.register(require("./plugins/primaryApiWorker"));
// fastify.register(require("./plugins/operatorAuthWorker"));
fastify.register(require("./plugins/regexCache"));
fastify.register(require("./plugins/liveFetchEngine"));
fastify.register(require("./plugins/liveFetchWorker"));
fastify.register(require("./plugins/calibrationWorker"));


// ===== Routes =====
const userRoutes = require("./routes/userRoutes");
const settingsRoutes = require("./routes/settings");
const sorterPayloadRoutes = require("./routes/sorterPayloadRoutes");
const ptlUploadRoutes = require("./routes/config-ptl-upload");
const ptlListRoutes = require("./routes/config-ptl-list");
const ptlActivateRoutes = require("./routes/config-ptl-activate");
const ptlDeleteRoutes = require("./routes/config-ptl-delete");
const ptlDownloadRoutes = require("./routes/config-ptl-download");
const ptlViewRoutes = require("./routes/config-ptl-view");
const sortDebugRoutes = require("./routes/sortDebugRoutes");
const ptlDeactivateRoutes = require("./routes/config-ptl-deactivate");
const sortEventsRoutes = require("./routes/sortEvents");
const bagMappingsRoutes = require("./routes/bagMappings");
const bagSensorsRoutes = require("./routes/bagSensors");
const operatorBagCloseRoutes = require("./routes/operatorBagClose");
const bagsRoutes = require("./routes/bags");
const bagsOverviewRoutes = require("./routes/bagsOverview");
const operatorAuthRoutes = require("./routes/operatorAuth");
const operatorUsersRoutes = require("./routes/operatorUsers");
const sortedPayloadsRoutes = require("./routes/sortedPayloads");
const productionReportRoutes = require("./routes/productionReportRoutes");
const calibrationLogsRoutes = require("./routes/calibrationLogs");
const operatorsManagementRoutes = require("./routes/operatorsManagement");
const bagsealEventsRoutes = require("./routes/bagsealEventsRoutes");
const parcelRoutes = require("./routes/parcelRoutes");
const sampleConfigDownloadRoutes = require("./routes/sampleConfigDownload");
const bagReadyCheckRoutes = require("./routes/bagReadyCheck");
const bagResetRoute = require("./routes/bagResetRoute");
const alarmHistoryRoutes = require("./routes/alarmHistoryRoutes");


const { FastifyAdapter } = require("@bull-board/fastify");

// ===== PostgreSQL Connection =====
const pool = new Pool({
  host: process.env.PG_HOST || "127.0.0.1",
  port: process.env.PG_PORT || 5432,
  user: process.env.PG_USER || "postgres",
  password: process.env.PG_PASSWORD || "your_password",
  database: process.env.PG_DB || "sorter",
  max: 20,
  idleTimeoutMillis: 30000,
});

// Test DB
(async () => {
  try {
    const res = await pool.query("SELECT current_database(), current_user;");
    console.log(`🟢 PostgreSQL OK → DB: ${res.rows[0].current_database}, User: ${res.rows[0].current_user}`);
  } catch (err) {
    console.error("❌ PostgreSQL connection failed:", err.message);
  }
})();

fastify.decorate("pg", pool);

// ======================================================
// 🔥 Rebuild Alarm State On Server Start
// ======================================================
async function resolveStaleAlarms() {
  const client = await fastify.pg.connect();
  try {
    // Any alarm with arrived_at but no resolved_at is a stale/orphaned alarm
    // from a previous server session. Mark it resolved at "now" (server restart time).
    const result = await client.query(`
      UPDATE alarm_history
      SET
        resolved_at      = NOW(),
        duration_seconds = EXTRACT(EPOCH FROM (NOW() - arrived_at))::INTEGER
      WHERE resolved_at IS NULL
    `);
    if (result.rowCount > 0) {
      console.log(`⚠️  Resolved ${result.rowCount} stale alarm(s) from previous session`);
    }
  } catch (err) {
    console.error("❌ resolveStaleAlarms error:", err);
  } finally {
    client.release();
  }
}

function tryImageWithRetry(wbn, maxWaitMs = 5000, intervalMs = 500) {
  const fs = require("fs");
  const uploadDir = require("path").join(__dirname, "uploads");
  const elapsed = { val: 0 };
 
  const timer = setInterval(async () => {
    elapsed.val += intervalMs;
 
    try {
      const files = fs.readdirSync(dwsImageDir);
      const matches = files.filter((f) => f.startsWith(wbn));
 
      if (matches.length > 0) {
        clearInterval(timer);
 
        matches.sort((a, b) => b.localeCompare(a));
        const latestFile = matches[0];
 
        if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir);
        const destFile  = `${wbn}-${Date.now()}.jpg`;
        const srcPath   = require("path").join(dwsImageDir, latestFile);
        const destPath  = require("path").join(uploadDir, destFile);
        fs.copyFileSync(srcPath, destPath);
 
        const newImagepath = `/uploads/${destFile}`;
 
        // Update DB row
        const client = await fastify.pg.connect();
        try {
          await client.query(
            `UPDATE primary_bin_data
             SET imagepath = $1
             WHERE wbn = $2
             AND imagepath = 'image_missing'`,
            [newImagepath, wbn]
          );
        } finally {
          client.release();
        }
 
        // Broadcast the image update to all bin-data clients
        const update = JSON.stringify({
          type: "IMAGE_UPDATE",
          wbn,
          imagepath: newImagepath,
        });
        binClients.forEach((c) => {
          if (c.readyState === 1) c.send(update);
        });
 
        console.log(`🖼️  Image found after retry for ${wbn}: ${newImagepath}`);
      } else if (elapsed.val >= maxWaitMs) {
        clearInterval(timer);
        console.log(`⚠️  No image found for ${wbn} after ${maxWaitMs}ms — staying as image_missing`);
      }
    } catch (e) {
      clearInterval(timer);
      console.error(`❌ Image retry error for ${wbn}:`, e.message);
    }
  }, intervalMs);
}


// ===== Register REST Routes =====
fastify.register(userRoutes, { prefix: "/api/users" });
fastify.register(settingsRoutes, { prefix: "/api/settings" });
fastify.register(sorterPayloadRoutes, { prefix: "/api/sorter-payloads" });
fastify.register(ptlUploadRoutes, { prefix: "/api" });
fastify.register(ptlListRoutes, { prefix: "/api" });
fastify.register(ptlActivateRoutes, { prefix: "/api" });
fastify.register(ptlDeleteRoutes, { prefix: "/api" });
fastify.register(ptlDownloadRoutes, { prefix: "/api" });
fastify.register(ptlViewRoutes, { prefix: "/api" });
fastify.register(ptlDeactivateRoutes, { prefix: "/api" });
fastify.register(sortDebugRoutes, { prefix: "/api" });
fastify.register(sortEventsRoutes, { prefix: "/api" });
fastify.register(bagMappingsRoutes, { prefix: "/api" });
fastify.register(bagSensorsRoutes, { prefix: "/api" });
fastify.register(operatorBagCloseRoutes, { prefix: "/api" });
fastify.register(bagsRoutes, { prefix: "/api" });
fastify.register(bagsOverviewRoutes, { prefix: "/api" });
fastify.register(operatorAuthRoutes, { prefix: "/api" });
fastify.register(operatorUsersRoutes, { prefix: "/api" });
fastify.register(sortedPayloadsRoutes, { prefix: "/api" });
fastify.register(productionReportRoutes, { prefix: "/api" });
fastify.register(calibrationLogsRoutes, { prefix: "/api" });
fastify.register(operatorsManagementRoutes, { prefix: "/api" });
fastify.register(bagsealEventsRoutes, { prefix: "/api" });
fastify.register(parcelRoutes, { prefix: "/api" });
fastify.register(sampleConfigDownloadRoutes, { prefix: "/api" });
fastify.register(bagReadyCheckRoutes, { prefix: "/api" });
fastify.register(bagResetRoute, { prefix: "/api" });
fastify.register(alarmHistoryRoutes, { prefix: "/api" });



// worker setup
const cutoffWorker = new Worker(
  path.join(__dirname, "workers", "cutoffWorker.js")
);

cutoffWorker.on("message", (msg) => {
  console.log("Cutoff Worker Message:", msg);
});

cutoffWorker.on("error", (err) => {
  console.error("❌ Cutoff Worker crashed:", err);
});

cutoffWorker.on("exit", (code) => {
  console.error(`❌ Cutoff Worker exited: ${code}`);
  // auto-restart
  new Worker(path.join(__dirname, "workers", "cutoffWorker.js"));
});

console.log("🟢 Cutoff Worker Started");


let cachedSettings = {
  live_fetching: false,
  calibration_wbn: null
};
let lastSettingsLoad = 0;

async function getCachedSettings() {
  const now = Date.now();

  // reload every 5 seconds
  if (now - lastSettingsLoad > 5000) {
    const res = await fastify.pg.query(
      "SELECT live_fetching, calibration_wbn FROM settings WHERE id = 1"
    );
    cachedSettings = res.rows[0] || {
      live_fetching: false,
      calibration_wbn: null
    };
    lastSettingsLoad = now;
  }

  return cachedSettings;
}

// ======================================================
// 5) WebSocket Setup (FIXED for Fastify)
// ======================================================
const server = fastify.server;
const wss = new WebSocketServer({ noServer: true });

const PING_INTERVAL = 30000; // 30 seconds

function heartbeat() {
  this.isAlive = true;
}

// Mark connection alive on pong
wss.on("connection", (ws) => {
  ws.isAlive = true;
  ws.on("pong", heartbeat);
});

// Ping clients periodically
const wsPingInterval = setInterval(() => {
  wss.clients.forEach((ws) => {
    if (ws.isAlive === false) {
      console.log("💀 WS terminated (no pong)");
      return ws.terminate();
    }

    ws.isAlive = false;
    ws.ping(); // 🔥 KEEP CONNECTION ALIVE
  });
}, PING_INTERVAL);

// Connected clients
const binClients = new Set();
const confirmationClients = new Set();
const sortResultClients = new Set();
const machineStatusClients = new Set();
const alarmState = new Map();

// Upgrade handler (CRITICAL FIX)
server.on("upgrade", (request, socket, head) => {
  const pathname = new URL(
    request.url,
    `http://${request.headers.host}`
  ).pathname;

  if (
    pathname === "/bin-data" ||
    pathname === "/confirmation-data" ||
    pathname === "/sort-result" ||
    pathname === "/bag-sensors" ||
    pathname === "/machine-status"
  ) {
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit("connection", ws, request);
    });
  } else {
    socket.destroy();
  }

});

// Broadcast helper
fastify.decorate("broadcastSortResult", (result) => {
  const msg = JSON.stringify(result);
  for (const ws of sortResultClients) {
    if (ws.readyState === 1) ws.send(msg);
  }
});

// ======================================================
// 6) WebSocket Routing
// ======================================================
wss.on("connection", async (ws, req) => {
  const wsPath = new URL(req.url, `http://${req.headers.host}`).pathname;

  // ----------------------------------------------------
  // BIN DATA WS
  // ----------------------------------------------------
  if (wsPath === "/bin-data") {
    console.log("📦 WS Connected: /bin-data");
    binClients.add(ws);

    ws.on("message", async (msg) => {
      try {
        const data = JSON.parse(msg);
        // ❤️ heartbeat support
        if (data?.type === "ping") {
          ws.send(JSON.stringify({ type: "pong" }));
          return;
        }
        console.log("📥 BIN Event:", data);

        const {
          id,
          wbn,
          length,
          width,
          height,
          weight,
          Volume,
          RealVolume,
          mode
        } = data;

        if (!wbn) return;

        // ------------------------------------------------
        // IMAGE MATCHING (UNCHANGED LOGIC, FIXED VAR)
        // ------------------------------------------------
        let imagepath = "image_missing";

        try {
          const fs = require("fs");
          const files = fs.readdirSync(dwsImageDir);
          const matchingFiles = files.filter((f) => f.startsWith(wbn));

          if (matchingFiles.length > 0) {
            matchingFiles.sort((a, b) => b.localeCompare(a));
            const latestFile = matchingFiles[0];


            const uploadDir = path.join(__dirname, "uploads");
            if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir);

            const destFile = `${wbn}-${Date.now()}.jpg`;
            const sourcePath = path.join(dwsImageDir, latestFile);
            const destPath = path.join(uploadDir, destFile);

            fs.copyFileSync(sourcePath, destPath);
            imagepath = `/uploads/${destFile}`;
          } else {
            setImmediate(() => tryImageWithRetry(wbn));
          }
        } catch (e) {
          console.error("❌ Image match error:", e);
        }

        // ------------------------------------------------
        // DB INSERT (UNCHANGED)
        // ------------------------------------------------
        const client = await fastify.pg.connect();
        try {
          await client.query(
            `INSERT INTO primary_bin_data
             (wbn, length, width, height, weight, volume, real_volume, imagepath, mode)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8, $9)`,
            [wbn, length, width, height, weight, Volume, RealVolume, imagepath, mode]
          );
        } finally {
          client.release();
        }

        // Prepare the payload for the UI
        const payload = JSON.stringify({
          id: data.id,
          wbn: data.wbn,
          length: data.length,
          width: data.width,
          height: data.height,
          weight: data.weight,
          volume: data.Volume,
          realvolume: data.RealVolume,
          mode: data.mode,
          status: "BIN_STORED",
          imagepath: imagepath, // This is the /uploads/... path
          time: new Date().toISOString()
        });

        // BROADCAST: Send to EVERYONE connected to /bin-data
        binClients.forEach((client) => {
          if (client.readyState === 1) { // 1 means OPEN
            client.send(payload);
          }
        });

        // ➤ Push sorting job (UNCHANGED)
        // await fastify.queues.sortEngineQueue.add("shipSort", { id, wbn });
        const settings = await getCachedSettings();
        // 🧪 CALIBRATION ROUTING (FIRST PRIORITY)
        if (settings.calibration_wbn && wbn === settings.calibration_wbn) {

          await fastify.queues.calibrationQueue.add(
            "calibration", data);

          console.log("🧪 Calibration box routed:", wbn);

          return; // 🔥 DO NOT PROCESS AS NORMAL PARCEL
        }

        if (settings.live_fetching === true) {
          // 🚀 LIVE FETCH PIPELINE
          await fastify.queues.liveFetchQueue.add("live-fetch", {
            id,
            wbn,
            length,
            width,
            height,
            weight,
            Volume,
            RealVolume
          });
        } else {
          // 🔁 EXISTING DB-BASED SORTING
          await fastify.queues.sortEngineQueue.add("shipSort", {
            id,
            wbn
          });
        }

      } catch (err) {
        console.error("❌ /bin-data WS error:", err);
        ws.send(JSON.stringify({ error: true, message: err.message }));
      }
    });

    ws.on("close", () => {
      console.log("❌ WS Closed: /bin-data");
      binClients.delete(ws);
    });

    return;
  }

  // ----------------------------------------------------
  // SORT RESULT WS (UNCHANGED)
  // ----------------------------------------------------
  if (wsPath === "/sort-result") {
    console.log("📦 WS Connected: /sort-result");
    sortResultClients.add(ws);
    ws.on("close", () => sortResultClients.delete(ws));
    return;
  }

  // ----------------------------------------------------
  // CONFIRMATION WS (UNCHANGED)
  // ----------------------------------------------------
  if (wsPath === "/confirmation-data") {
    console.log("📝 WS Connected: /confirmation-data");
    confirmationClients.add(ws);
    ws.on("message", async (msg) => {
      try {
        const data = JSON.parse(msg);
        console.log(":outbox_tray: CONFIRMATION Event:", data);
        const id = data.id;
        const wbn = data.wbn || data.barcode;
        const sort = data.sort;
        const bag_code = data.bag_code;
        if (!wbn) {
          console.warn(":warning: Received confirmation without WBN:", data);
          return;
        }
        // ONLY handle 'success'
        if (sort == "reject") {
          ws.send(JSON.stringify({ id, wbn, status: "CONFIRM_IGNORED" }));
          return;
        }
        if (!bag_code) {
          console.warn(":warning: Missing bag_code in confirmation:", data);
          ws.send(JSON.stringify({ id, wbn, status: "NO_BAG_CODE" }));
          return;
        }
        await fastify.queues.primaryApiQueue.add("primary", {
          wbn: data.wbn,
          bag_code: data.bag_code,
          status: data.status,       // SORTED or REJECT
          reason: data.reason
        });
        // ----------------------------------------------------
        // 2) ENQUEUE NEW confirmSort queue
        // ----------------------------------------------------
        await fastify.queues.confirmSortQueue.add("confirm", {
          id,
          wbn,
          bag_code,
          sort,                       // "success"
          status: data.status || null,
          reason: data.reason || null
        });
        // ----------------------------------------------------
        // 3) Send response to PLC
        // ----------------------------------------------------
        ws.send(JSON.stringify({ id, wbn, status: "CONFIRM_QUEUED" }));
      } catch (err) {
        console.error(":x: confirmation WS error:", err);
      }
    });

    ws.on("close", () => confirmationClients.delete(ws));
    return;
  }

  // ----------------------------------------------------
  // MACHINE STATUS WS (ALARMS + HISTORY)
  // ----------------------------------------------------
  if (wsPath === "/machine-status") {
    console.log("🚨 WS Connected: /machine-status");
    machineStatusClients.add(ws);

    // Send current alarm state immediately on connect
    // (fixes alarms disappearing on page refresh)
    if (alarmState.size > 0) {
      const snapshot = {};
      alarmState.forEach((val, key) => { snapshot[key] = val; });
      ws.send(JSON.stringify({
        type: "ALARM_UPDATE",
        data: snapshot,
        time: new Date().toISOString(),
      }));
      console.log(`📡 Sent alarm snapshot (${alarmState.size} codes) to new client`);
    }

    ws.on("message", async (msg) => {
      try {
        const data = JSON.parse(msg);

        if (data?.type === "ping") {
          ws.send(JSON.stringify({ type: "pong" }));
          return;
        }

        const alarmDictionary = require("./config/alarmDictionary");
        const client = await fastify.pg.connect();

        try {
          for (const code in data) {
            const newState = Number(data[code]);
            const oldState = alarmState.get(code) || 0;

            // 🚨 ARRIVED
            if (oldState === 0 && newState === 1) {
              const message = alarmDictionary[code]?.message || "UNKNOWN";
              await client.query(
                `INSERT INTO alarm_history (code, message, arrived_at)
                 VALUES ($1, $2, NOW())`,
                [code, message]
              );
              console.log(`🟢 Alarm Arrived: ${code}`);
            }

            // ✅ RESOLVED
            if (oldState === 1 && newState === 0) {
              await client.query(
                `UPDATE alarm_history
                 SET
                   resolved_at      = NOW(),
                   duration_seconds = EXTRACT(EPOCH FROM (NOW() - arrived_at))::INTEGER
                 WHERE code = $1
                 AND resolved_at IS NULL`,
                [code]
              );
              console.log(`🔴 Alarm Resolved: ${code}`);
            }

            alarmState.set(code, newState);
          }
        } finally {
          client.release();
        }

        // 📡 Broadcast to all connected clients
        const payload = JSON.stringify({
          type: "ALARM_UPDATE",
          data,
          time: new Date().toISOString(),
        });

        machineStatusClients.forEach((c) => {
          if (c.readyState === 1) c.send(payload);
        });

      } catch (err) {
        console.error("❌ /machine-status WS error:", err);
      }
    });

    ws.on("close", () => {
      console.log("❌ WS Closed: /machine-status");
      machineStatusClients.delete(ws);
    });

    return;
  }

  // ----------------------------------------------------
  // BAG SENSORS WS (UNCHANGED)
  // ----------------------------------------------------
  if (wsPath === "/bag-sensors") {
    console.log("WS Connected: /bag-sensors");
    ws.on("message", async (msg) => {
      try {
        const data = JSON.parse(msg);  // contains btn1..btn96 + snr1..snr96
        console.log(data);
        const client = await fastify.pg.connect();
        try {
          await client.query("BEGIN");
          for (let i = 1; i <= 96; i++) {
            let btnKey = `btn${i}`;
            let snrKey = `snr${i}`;
            // Update btni
            await client.query(
              `UPDATE bag_sensors
             SET value = $1, updated_at = NOW()
             WHERE chute_id = $2`,
              [data[btnKey] ?? 0, btnKey]
            );
            // Update snri
            await client.query(
              `UPDATE bag_sensors
             SET value = $1, updated_at = NOW()
             WHERE chute_id = $2`,
              [data[snrKey] ?? 0, snrKey]
            );
          }
          await client.query("COMMIT");
          ws.send(JSON.stringify({ status: "UPDATED" }));
        } catch (err) {
          await client.query("ROLLBACK");
          console.error("DB Update Error:", err);
          ws.send(JSON.stringify({ error: err.message }));
        } finally {
          client.release();
        }
      } catch (err) {
        console.error("bag-sensors WS error:", err);
      }
    });
    ws.on("close", () => console.log("WS Closed: /bag-sensors"));
    return;
  }
});


fastify.get("/debug/queues", (req, reply) => {
  return reply.send({ queues: fastify.queues });
});

const serverAdapter = new FastifyAdapter();

fastify.after(() => {
  const { createBullBoard } = require("@bull-board/api");
  const { BullMQAdapter } = require("@bull-board/api/bullMQAdapter");

  if (!fastify.queues) {
    fastify.log.error("❌ Queues not registered, Bull Board disabled");
    return;
  }

  const { ptlConfigQueue,
    sorterQueue,
    sortEngineQueue,
    sortEngineDLQ,
    confirmEngineDLQ,
    primaryApiQueue,
    bagSealEventQueue,
    confirmSortQueue,
    calibrationQueue } = fastify.queues;

  createBullBoard({
    queues: [
      new BullMQAdapter(ptlConfigQueue),
      new BullMQAdapter(sorterQueue),
      new BullMQAdapter(sortEngineQueue),
      new BullMQAdapter(sortEngineDLQ),
      new BullMQAdapter(confirmEngineDLQ),
      new BullMQAdapter(confirmSortQueue),
      new BullMQAdapter(primaryApiQueue),
      new BullMQAdapter(bagSealEventQueue),
      new BullMQAdapter(calibrationQueue),
    ],
    serverAdapter,
  });

  fastify.register(serverAdapter.registerPlugin(), {
    prefix: "/admin/queues", // Dashboard URL
  });

  fastify.log.info("📊 Bull Board running at /admin/queues");
});

// ===== CORS =====
fastify.register(fastifyCors, {
  origin: "*",
  methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
});

fastify.register(require("@fastify/static"), {
  root: path.join(process.cwd(), "configfiles"),
  prefix: "/config-files/",
  decorateReply: false   // 🔥 THIS FIXES THE ERROR
});

fastify.register(require("@fastify/static"), {
  root: path.join(__dirname, "uploads"),
  prefix: "/uploads/",
  decorateReply: false
});

// ===== Static Frontend Build =====
fastify.register(fastifyStatic, {
  root: path.join(__dirname, "../wms-frontend/build"),
  prefix: "/",
});

// ===== Fallback to SPA =====
fastify.setNotFoundHandler((req, reply) => {
  reply.sendFile("index.html");
});

// ===== Start Server =====
// ✅ CHANGE 1: added `async` to callback
// ✅ CHANGE 2: added `await resolveStaleAlarms()` — was defined above but never called
fastify.listen({ port: 5001, host: "0.0.0.0" }, async (err, addr) => {
  if (err) {
    console.error(err);
    process.exit(1);
  }
  console.log(`🚀 Server running at ${addr}`);
  await resolveStaleAlarms();
});

fastify.addHook("onClose", (instance, done) => {
  clearInterval(wsPingInterval);
  done();
});