// workers/decisionWorker.js
const kafka = require("../config/kafka");
const { getPayloadByWbn, moveToSorted } = require("../models/SorterPayload");
const { resolveShipmentBag } = require("../models/BagDecision");
const { insertDecision } = require("../models/BoxDecision");
const { insertFailedPayload } = require("../models/FailedPayload");
const { broadcastSortResult } = require("../server");

const consumer = kafka.consumer({ groupId: "decision-workers" });

async function startDecisionWorker() {
  await consumer.connect();
  await consumer.subscribe({ topic: "bin-events", fromBeginning: false });

  console.log("⚙️ DecisionWorker subscribed to bin-events");

  await consumer.run({
    eachMessage: async ({ message }) => {
      let event;

      try {
        event = JSON.parse(message.value.toString());
      } catch (err) {
        console.error("❌ invalid JSON in bin-events:", err);
        return;
      }

      // Example event: { "id01": "WBN123", "id02": "WBN987" }
      for (const [inductPoint, wbn] of Object.entries(event)) {
        if (!wbn) continue;

        try {
          const payload = await getPayloadByWbn(wbn);

          // 1) Payload missing -> immediate reject
          if (!payload) {
            await insertDecision({
              wbn,
              induct_point: inductPoint,
              decided_bag: "R001",
              decision_type: "REJECTED",
              rejection_code: "PAYLOAD_NOT_FOUND",
            });

            await insertFailedPayload(wbn, "PAYLOAD_NOT_FOUND", event);

            broadcastSortResult({
              [inductPoint]: {
                barcode: wbn,
                bag: "R001",
                status: "REJECTED",
                reason: "PAYLOAD_NOT_FOUND",
              },
            });

            console.warn(`❌ Reject WBN=${wbn}: PAYLOAD_NOT_FOUND`);
            continue;
          }

          // 2) Run decision engine
          const bag = await resolveShipmentBag(payload);
          const isRejected = !bag || bag.reason !== "OK";
          const bagId = isRejected ? "R001" : bag.bag_id;
          const rejectionCode = isRejected ? bag?.reason || "REJECTED" : null;

          await insertDecision({
            wbn,
            induct_point: inductPoint,
            decided_bag: bagId,
            decision_type: isRejected ? "REJECTED" : "SORTED",
            rejection_code: rejectionCode,
          });

          if (isRejected) {
            await insertFailedPayload(wbn, rejectionCode, payload);

            broadcastSortResult({
              [inductPoint]: {
                barcode: wbn,
                bag: bagId,
                status: "REJECTED",
                reason: rejectionCode,
              },
            });

            console.warn(`🚫 Reject WBN=${wbn} → ${rejectionCode}`);
            continue;
          }

          // 3) SORT OK → Move payload & send WS
          await moveToSorted(wbn);

          broadcastSortResult({
            [inductPoint]: {
              barcode: wbn,
              bag: bagId,
              status: "SORTED",
              reason: null,
            },
          });

          console.log(
            `📦 SORT OK WBN=${wbn} → BAG=${bagId} (Induct ${inductPoint})`
          );
        } catch (err) {
          console.error("❌ DecisionWorker failed:", err, "event:", event);
        }
      }
    },
  });
}

module.exports = startDecisionWorker;
