import { readFile } from "node:fs/promises";
import mqtt from "mqtt";
import { config } from "../src/config.js";
import { detectMime } from "../src/mqtt/mqtt-subscriber.js";

const imagePath = process.argv[2];
if (!imagePath) throw new Error("用法：npm run mqtt:publish -- <JPEG路徑>");
if (!config.mqtt.brokerUrl) throw new Error("MQTT_BROKER_URL 未設定");
const image = await readFile(imagePath);
if (detectMime(image) !== "image/jpeg") throw new Error("檔案不是有效的 JPEG");
if (!config.mqtt.topic.endsWith("/image")) throw new Error("MQTT_TOPIC 必須是裝置的 /image topic");

const baseTopic = config.mqtt.topic.slice(0, -"/image".length);
const captureId = new Date().toISOString().replace(/\D/g, "").slice(0, 17);
const capturedAt = new Date().toISOString().slice(0, 19);

const client = mqtt.connect(config.mqtt.brokerUrl, { username: config.mqtt.username, password: config.mqtt.password });
const timeout = setTimeout(() => client.destroy(new Error("MQTT 發布逾時")), 10_000);

try {
  await new Promise<void>((resolve, reject) => {
    client.once("connect", resolve);
    client.once("error", reject);
  });
  await publish(`${baseTopic}/info`, JSON.stringify({
    device_id: config.mqtt.deviceId, device_type: "camera", model: "ESP32-CAM",
    camera: "OV2640", firmware: "LifePilot_v1"
  }));
  await publish(`${baseTopic}/status`, "ONLINE");
  await publish(`${baseTopic}/meta`, JSON.stringify({
    device_id: config.mqtt.deviceId, capture_id: captureId, timestamp: capturedAt,
    image_format: "jpeg", transport: "binary"
  }));
  await publish(config.mqtt.topic, image);
  console.log(`已發布 capture ${captureId}（${image.length} bytes）`);
} finally {
  clearTimeout(timeout);
  client.end();
}

function publish(topic: string, payload: string | Buffer) {
  return new Promise<void>((resolve, reject) => client.publish(topic, payload, { qos: 0, retain: false }, error => error ? reject(error) : resolve()));
}
