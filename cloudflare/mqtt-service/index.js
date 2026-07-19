import http from "node:http";
import mqtt from "mqtt";

const brokerUrl = process.env.MQTT_BROKER_URL || "mqtt://mqttgo.io:1883";
const topicFilter = process.env.MQTT_TOPIC_FILTER || "lifepilot/device/+/+";
const ingestUrl = process.env.INGEST_URL || "http://ingest.internal/internal/ingest";
let mqttStatus = "connecting";
let lastMessageAt = null;
let processed = 0;
let failed = 0;
let processingQueue = Promise.resolve();

const client = mqtt.connect(brokerUrl, { reconnectPeriod: 3000, connectTimeout: 10_000, clean: true });
client.on("connect", () => client.subscribe(topicFilter, { qos: 0 }, error => {
  mqttStatus = error ? "error" : "connected";
  console.log(JSON.stringify({ event: error ? "mqtt_subscribe_failed" : "mqtt_subscribed", topicFilter, error: error?.message }));
}));
client.on("reconnect", () => { mqttStatus = "connecting"; });
client.on("offline", () => { mqttStatus = "disconnected"; });
client.on("error", error => { mqttStatus = "error"; console.error(JSON.stringify({ event: "mqtt_error", error: error.message })); });
client.on("message", (topic, payload) => {
  lastMessageAt = new Date().toISOString();
  processingQueue = processingQueue.then(() => forwardMessage(topic, payload)).catch(error => {
    failed++;
    console.error(JSON.stringify({ event: "message_queue_failed", topic, error: String(error) }));
  });
});

async function forwardMessage(topic, payload) {
  try {
    const messageType = topic.split("/").at(-1);
    const contentType = messageType === "image" ? detectMime(payload) : messageType === "status" ? "text/plain" : "application/json";
    if (!contentType) throw new Error("invalid JPEG payload");
    const response = await fetch(ingestUrl, { method: "POST", headers: { "content-type": contentType, "content-length": String(payload.length), "x-mqtt-topic": topic }, body: payload });
    if (!response.ok) throw new Error(`ingest ${response.status}`);
    processed++;
    console.log(JSON.stringify({ event: "mqtt_message_processed", topic, bytes: payload.length, result: await response.json() }));
  } catch (error) {
    failed++;
    console.error(JSON.stringify({ event: "mqtt_message_failed", topic, error: String(error) }));
  }
}

const server = http.createServer((request, response) => {
  if (request.url === "/health" || request.url === "/") {
    response.writeHead(mqttStatus === "error" ? 503 : 200, { "content-type": "application/json" });
    response.end(JSON.stringify({ ok: mqttStatus !== "error", mqtt: mqttStatus, topicFilter, lastMessageAt, processed, failed }));
    return;
  }
  response.writeHead(404).end();
});
server.listen(8080, "0.0.0.0", () => console.log(JSON.stringify({ event: "health_server_started", port: 8080 })));

function detectMime(data) {
  if (data.length >= 4 && data[0] === 0xff && data[1] === 0xd8
    && data[data.length - 2] === 0xff && data[data.length - 1] === 0xd9) return "image/jpeg";
}

function shutdown() {
  client.end(true);
  server.close(() => process.exit());
}
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
