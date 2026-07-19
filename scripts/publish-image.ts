import { readFile } from "node:fs/promises";
import mqtt from "mqtt";
import { config } from "../src/config.js";
import { detectMime } from "../src/mqtt/mqtt-subscriber.js";

const imagePath = process.argv[2];
if (!imagePath) throw new Error("用法：npm run mqtt:publish -- <JPEG或PNG路徑>");
if (!config.mqtt.brokerUrl) throw new Error("MQTT_BROKER_URL 未設定");
const image = await readFile(imagePath);
if (!detectMime(image)) throw new Error("檔案不是有效的 JPEG 或 PNG");

const client = mqtt.connect(config.mqtt.brokerUrl, { username: config.mqtt.username, password: config.mqtt.password });
const timeout = setTimeout(() => { client.end(true); throw new Error("MQTT 發布逾時"); }, 10_000);
client.on("connect", () => client.publish(config.mqtt.topic, image, { qos: 0 }, error => {
  clearTimeout(timeout);
  if (error) { console.error(error); process.exitCode = 1; }
  else console.log(`已發布 ${image.length} bytes 至 ${config.mqtt.topic}`);
  client.end();
}));
client.on("error", error => { clearTimeout(timeout); console.error(error); process.exitCode = 1; client.end(true); });
