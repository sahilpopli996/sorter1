// config/kafka.js
const { Kafka } = require("kafkajs");
require("dotenv").config();

const brokers = (process.env.KAFKA_BROKERS || "localhost:9092").split(",");

const kafka = new Kafka({
  clientId: "sorter-system",
  brokers,
});

module.exports = kafka;
