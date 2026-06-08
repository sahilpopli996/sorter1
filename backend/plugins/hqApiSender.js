// workers/hqApiSender.js
const kafka = require("../config/kafka");
const axios = require("axios");
const { updateVendorStatus } = require("../models/BoxDecision");
const { insertFailedPayload } = require("../models/FailedPayload");
const { logApiRequest } = require("../models/ApiRequestLog");

const consumer = kafka.consumer({ groupId: "hq-api-sender" });

const HQ_API_URL = process.env.HQ_API_URL;
if (!HQ_API_URL) {
  console.error("❌ HQ_API_URL missing");
  process.exit(1);
}

// axios instance (token loaded per request rather than static header)
function createApiClient() {
  return axios.create({
    timeout: 5000,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${process.env.HQ_API_TOKEN}`,
    },
  });
}

async function startHqApiSender() {
  await consumer.connect();
  await consumer.subscribe({ topic: "hq-api-events", fromBeginning: false });

  console.log("📮 HQ Api Sender subscribed to hq-api-events");

  await consumer.run({
    eachMessage: async ({ message }) => {
      let evt;
      try {
        evt = JSON.parse(message.value.toString());
      } catch (err) {
        console.error("❌ Invalid JSON in hq-api-events:", err);
        return;
      }

      const { wbn, bagId, inductPoint } = evt;
      if (!wbn || !bagId) {
        console.warn("⚠ Invalid event:", evt);
        return;
      }

      const reqPayload = {
        awbNumber: wbn,
        bagId,
        inductPoint,
        status: "SORTED",
        eventTime: new Date().toISOString(),
      };

      let attempt = 0;
      while (attempt < 3) {
        attempt++;
        try {
          const api = createApiClient(); // ensures latest token used
          const res = await api.post(HQ_API_URL, reqPayload);

          await updateVendorStatus(wbn, "SUCCESS", res.data);
          await logApiRequest(wbn, bagId, "SUCCESS", reqPayload, res.data);

          console.log(`🟢 HQ API SUCCESS WBN=${wbn} (attempt ${attempt})`);
          return; // stop retry
        } catch (err) {
          const errData = err.response ? err.response.data : err.message;

          await logApiRequest(wbn, bagId, "FAILED", reqPayload, errData);
          console.error(`❌ HQ API FAIL WBN=${wbn} attempt=${attempt}`, errData);

          if (attempt >= 3) {
            await updateVendorStatus(wbn, "FAILED", errData);
            await insertFailedPayload(wbn, "HQ_API_FAILED", {
              req: reqPayload,
              error: errData,
            });
            return;
          }

          // exponential retry delay
          await new Promise((res) => setTimeout(res, attempt * 1200));
        }
      }
    },
  });
}

module.exports = startHqApiSender;
