// workers/vendorWorker.js
const kafka = require("../config/kafka");
const axios = require("axios");
const { updateVendorStatus } = require("../models/BoxDecision");
const { logVendorAttempt } = require("../models/VendorCall");
const { vendorCallsTotal } = require("../config/metrics");

const consumer = kafka.consumer({ groupId: "vendor-workers" });
const producer = kafka.producer();

const MAX_RETRIES = parseInt(process.env.MAX_VENDOR_RETRIES || "5", 10);
const VENDOR_API_URL = process.env.VENDOR_API_URL;
const VENDOR_API_KEY = process.env.VENDOR_API_KEY;

async function startVendorWorker() {
  await consumer.connect();
  await producer.connect();
  await consumer.subscribe({ topic: "vendor-calls", fromBeginning: false });
  console.log("📤 Vendor Worker subscribed to vendor-calls");

  await consumer.run({
    eachMessage: async ({ message }) => {
      const data = JSON.parse(message.value.toString());
      const { wbn, bag_id, chute_id, rejection_code, tries = 0 } = data;

      const headers = {
        "Content-Type": "application/json",
        "x-api-key": VENDOR_API_KEY,
        "x-idempotency-key": wbn,
      };

      const body = {
        barcode: wbn,
        bag_id,
        chute_id,
        status: rejection_code ? "fail" : "success",
        rejection_type: rejection_code || "",
      };

      try {
        const res = await axios.post(VENDOR_API_URL, body, {
          headers,
          timeout: 5000,
        });

        await logVendorAttempt({
          wbn,
          bag_id,
          chute_id,
          status: "SUCCESS",
          request_payload: body,
          response_payload: res.data,
        });

        await updateVendorStatus(wbn, "SUCCESS", res.data);
        vendorCallsTotal.inc({ status: "success" });

        console.log(`✅ Vendor call success for ${wbn}`);
      } catch (err) {
        console.error(`❌ Vendor call failed for ${wbn}:`, err.message);
        vendorCallsTotal.inc({ status: "failed" });

        const newTries = tries + 1;

        await logVendorAttempt({
          wbn,
          bag_id,
          chute_id,
          status: newTries >= MAX_RETRIES ? "FAILED" : "PENDING",
          request_payload: body,
          response_payload: { error: err.message },
        });

        if (newTries >= MAX_RETRIES) {
          await updateVendorStatus(wbn, "FAILED", { error: err.message });
          // push to DLQ topic if you want
          await producer.send({
            topic: "vendor-calls-dlq",
            messages: [{ key: wbn, value: JSON.stringify({ ...data, finalError: err.message }) }],
          });
        } else {
          // retry with incremented tries
          await producer.send({
            topic: "vendor-calls",
            messages: [{ key: wbn, value: JSON.stringify({ ...data, tries: newTries }) }],
          });
        }
      }
    },
  });
}

module.exports = startVendorWorker;
