// plugins/queues.js
const fp = require("fastify-plugin");
const { Queue } = require("bullmq");
const IORedis = require("ioredis");
require("dotenv").config();

module.exports = fp(async function queuesPlugin(fastify, opts) {
  const connection = new IORedis({
    host: process.env.REDIS_HOST || "127.0.0.1",
    port: process.env.REDIS_PORT || 6379,
    maxRetriesPerRequest: null,
  });

  const ptlConfigQueue = new Queue("ptlConfigQueue", {
    connection,
    defaultJobOptions: {
      removeOnComplete: true,
      attempts: 4,
      backoff: { type: "exponential", delay: 2000 },
    },
  });

  const sorterQueue = new Queue("sorterQueue", {
    connection,
    defaultJobOptions: {
      removeOnComplete: true,
      attempts: 4,
      backoff: { type: "exponential", delay: 2000 },
    },
  });


  // MAIN SORT QUEUE
  const sortEngineQueue = new Queue("sortEngineQueue", {
    connection,
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: "exponential", delay: 5000 },
      removeOnComplete: true,
      removeOnFail: false,
    },
  });


  // CONFIRMATION QUEUE for data deleting
  const confirmSortQueue = new Queue("confirmSortQueue", {
    connection,
    defaultJobOptions: {
      attempts: 5,
      backoff: { type: "exponential", delay: 5000 },
      removeOnComplete: true,
      removeOnFail: false,
    },
  });

    // CONFIRMATION QUEUE for data deleting
  const liveFetchQueue = new Queue("liveFetchQueue", {
    connection,
    defaultJobOptions: {
      attempts: 5,
      backoff: { type: "exponential", delay: 5000 },
      removeOnComplete: true,
      removeOnFail: false,
    },
  });



  const bagSealEventQueue = new Queue("bag-seal-event", {
    connection,
    defaultJobOptions: {
      attempts: 12,                            // retry up to 12 times
      backoff: { type: "exponential", delay: 5000 }, // 5s, 10s, 20s, ...
      removeOnComplete: true,
      removeOnFail: false,
    },
  });

  const primaryApiQueue = new Queue("primaryApiQueue", {
    connection,
    defaultJobOptions: {
      attempts: 4,
      backoff: { type: "exponential", delay: 3000 },
      removeOnComplete: true,
      removeOnFail: false
    }
  });
  const calibrationQueue = new Queue("calibrationQueue", {
    connection,
    defaultJobOptions: {
      attempts: 4,
      backoff: { type: "exponential", delay: 3000 },
      removeOnComplete: true,
      removeOnFail: true
    }
  });

  // OPTIONAL DLQ queues (if you want separate queues)
  const sortEngineDLQ = new Queue("sortEngineDLQ", { connection });
  const confirmEngineDLQ = new Queue("confirmEngineDLQ", { connection });

  fastify.decorate("queues", {
    ptlConfigQueue,
    sorterQueue,
    sortEngineQueue,
    confirmSortQueue,
    liveFetchQueue,
    bagSealEventQueue,
    primaryApiQueue,
    calibrationQueue,
    sortEngineDLQ,
    confirmEngineDLQ
  });

  console.log("🐂 BullMQ Queues registered");
});
