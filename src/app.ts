import express from "express";
import { resolve } from "node:path";
import { OpenAiFallDetector, DemoFallDetector } from "./ai/fall-detector.js";
import { config } from "./config.js";
import { EventRepository } from "./events/event-repository.js";
import { EventService } from "./events/event-service.js";
import { LineService, ConsoleNotificationService } from "./line/line-service.js";
import { createLineWebhook } from "./line/line-webhook.js";
import { detectMime, startMqttSubscriber, type MqttSubscriber } from "./mqtt/mqtt-subscriber.js";

const detector = config.openai.apiKey ? new OpenAiFallDetector(config.openai.apiKey, config.openai.model) : new DemoFallDetector();
const notifications = config.line.accessToken && config.line.elderUserId && config.line.familyUserId
  ? new LineService(config.line.accessToken, config.line.elderUserId, config.line.familyUserId) : new ConsoleNotificationService();
const events = new EventService(new EventRepository(config.databasePath), detector, notifications, config.imageDirectory);
const app = express();
let mqttSubscriber: MqttSubscriber = { getStatus: () => config.mqtt.brokerUrl ? "connecting" : "disabled" };

app.use("/webhooks/line", express.raw({ type: "application/json" }), createLineWebhook(events, config.line.channelSecret));
app.use(express.json());
app.use(express.static(resolve("public")));
app.use("/images", express.static(resolve(config.imageDirectory)));
app.get("/api/health", (_req, res) => res.json({
  ok: true,
  mqtt: { configured: Boolean(config.mqtt.brokerUrl), status: mqttSubscriber.getStatus(), broker: config.mqtt.brokerUrl, topic: config.mqtt.topic },
  ai: { configured: Boolean(config.openai.apiKey), mode: config.openai.apiKey ? "openai" : "demo", model: config.openai.model },
  line: { configured: Boolean(config.line.accessToken && config.line.elderUserId && config.line.familyUserId), mode: config.line.accessToken ? "line" : "console" }
}));
app.get("/api/events", (_req, res) => res.json(events.list().map(event => ({ ...event, imageUrl: `/images/${event.imagePath.split(/[\\/]/).pop()}` }))));
app.post("/api/images", express.raw({ type: ["image/jpeg", "image/png"], limit: "10mb" }), async (req, res) => {
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: "請上傳 JPEG 或 PNG 圖片" });
  const mime = detectMime(req.body); if (!mime) return res.status(415).json({ error: "不支援的圖片格式" });
  const demo = !config.openai.apiKey && req.query.demo === "fall"
    ? { isFall: true, confidence: 0.91, reason: "Demo：偵測到人物疑似倒臥地面" }
    : !config.openai.apiKey && req.query.demo === "safe"
      ? { isFall: false, confidence: 0.96, reason: "Demo：未偵測到跌倒" }
      : undefined;
  res.status(201).json(await events.processImage(String(req.query.deviceId || "manual-upload"), req.body, mime, demo));
});
app.post("/api/events/:id/respond", async (req, res) => {
  const action = req.body?.action;
  if (action !== "safe" && action !== "need_help") return res.status(400).json({ error: "action 必須是 safe 或 need_help" });
  const event = await events.respond(req.params.id, action);
  return event ? res.json(event) : res.status(404).json({ error: "找不到事件" });
});

const server = app.listen(config.port, () => {
  console.log(`老人照護 AI 中台：http://localhost:${config.port}`);
  mqttSubscriber = startMqttSubscriber(config.mqtt, events);
});

server.on("error", error => {
  console.error(`後端啟動失敗（PORT ${config.port}）：`, error);
  process.exitCode = 1;
});

function shutdown() {
  mqttSubscriber.client?.end(true);
  server.close(() => process.exit());
}
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
