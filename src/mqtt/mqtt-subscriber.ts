import mqtt, { type MqttClient } from "mqtt";
import type { EventService } from "../events/event-service.js";

export type MqttConnectionStatus = "disabled" | "connecting" | "connected" | "disconnected" | "error";
export interface MqttSubscriber { client?: MqttClient; getStatus(): MqttConnectionStatus; }

export function startMqttSubscriber(options: { brokerUrl?: string; username?: string; password?: string; topic: string; deviceId: string }, events: EventService): MqttSubscriber {
  let status: MqttConnectionStatus = options.brokerUrl ? "connecting" : "disabled";
  if (!options.brokerUrl) { console.log("MQTT_BROKER_URL 未設定，略過 MQTT 連線"); return { getStatus: () => status }; }
  const client = mqtt.connect(options.brokerUrl, { username: options.username, password: options.password, reconnectPeriod: 3000 });
  client.on("connect", () => client.subscribe(options.topic, error => {
    status = error ? "error" : "connected";
    error ? console.error("MQTT 訂閱失敗", error) : console.log(`MQTT 已訂閱 ${options.topic}`);
  }));
  client.on("message", async (_topic, payload) => {
    const mimeType = detectMime(payload);
    if (!mimeType) return console.warn("忽略非 JPEG/PNG MQTT payload");
    const event = await events.processImage(options.deviceId, payload, mimeType);
    console.log(`完成事件 ${event.id}: ${event.status}`);
  });
  client.on("reconnect", () => { status = "connecting"; });
  client.on("offline", () => { status = "disconnected"; });
  client.on("error", error => { status = "error"; console.error("MQTT 錯誤", error.message); });
  return { client, getStatus: () => status };
}

export function detectMime(data: Buffer): "image/jpeg" | "image/png" | undefined {
  if (data[0] === 0xff && data[1] === 0xd8) return "image/jpeg";
  if (data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "image/png";
}
