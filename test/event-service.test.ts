import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, test } from "node:test";
import type { FallDetector } from "../src/ai/fall-detector.js";
import { EventRepository } from "../src/events/event-repository.js";
import { EventService } from "../src/events/event-service.js";
import type { FallDetectionResult, FallEvent } from "../src/events/event-model.js";
import type { NotificationService } from "../src/line/line-service.js";

const temporaryDirectories: string[] = [];
afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map(path => rm(path, { recursive: true, force: true })));
});

class FakeDetector implements FallDetector {
  constructor(private readonly result: FallDetectionResult | Error) {}
  async detect() {
    if (this.result instanceof Error) throw this.result;
    return this.result;
  }
}

class FakeNotifications implements NotificationService {
  elderQuestions = 0;
  familyAlerts = 0;
  constructor(private readonly failAt?: "elder" | "family") {}
  async askElderForHelp(_event: FallEvent) {
    this.elderQuestions++;
    if (this.failAt === "elder") throw new Error("LINE elder failed");
  }
  async notifyFamily(_event: FallEvent) {
    this.familyAlerts++;
    if (this.failAt === "family") throw new Error("LINE family failed");
  }
}

async function setup(result: FallDetectionResult | Error, notifications = new FakeNotifications()) {
  const directory = await mkdtemp(join(tmpdir(), "elder-care-test-"));
  temporaryDirectories.push(directory);
  const service = new EventService(new EventRepository(":memory:"), new FakeDetector(result), notifications, directory);
  return { service, notifications };
}

const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);

test("未跌倒圖片記錄為 NO_FALL，且不通知長輩", async () => {
  const { service, notifications } = await setup({ isFall: false, confidence: 0.98, reason: "人物站立" });
  const event = await service.processImage("camera-test", jpeg, "image/jpeg");
  assert.equal(event.status, "NO_FALL");
  assert.equal(event.isFall, false);
  assert.equal(notifications.elderQuestions, 0);
});

test("疑似跌倒後詢問長輩，安全回覆會關閉事件", async () => {
  const { service, notifications } = await setup({ isFall: true, confidence: 0.9, reason: "人物倒臥" });
  const detected = await service.processImage("camera-test", jpeg, "image/jpeg");
  assert.equal(detected.status, "WAITING_ELDER_RESPONSE");
  assert.equal(notifications.elderQuestions, 1);
  const resolved = await service.respond(detected.id, "safe");
  assert.equal(resolved?.status, "ELDER_SAFE");
  assert.ok(resolved?.elderRespondedAt);
});

test("需要協助會通知家屬，重複回覆不會重複通知", async () => {
  const { service, notifications } = await setup({ isFall: true, confidence: 0.9, reason: "人物倒臥" });
  const detected = await service.processImage("camera-test", jpeg, "image/jpeg");
  const notified = await service.respond(detected.id, "need_help");
  assert.equal(notified?.status, "FAMILY_NOTIFIED");
  assert.equal(notifications.familyAlerts, 1);
  const duplicate = await service.respond(detected.id, "need_help");
  assert.equal(duplicate?.status, "FAMILY_NOTIFIED");
  assert.equal(notifications.familyAlerts, 1);
});

test("通知長輩失敗時保留同一事件並標記 FAILED", async () => {
  const notifications = new FakeNotifications("elder");
  const { service } = await setup({ isFall: true, confidence: 0.9, reason: "人物倒臥" }, notifications);
  const event = await service.processImage("camera-test", jpeg, "image/jpeg");
  assert.equal(event.status, "FAILED");
  assert.match(event.error || "", /LINE elder failed/);
  assert.equal(service.list().length, 1);
});

test("AI 分析失敗會建立可查詢的 FAILED 事件", async () => {
  const { service } = await setup(new Error("OpenAI unavailable"));
  const event = await service.processImage("camera-test", jpeg, "image/jpeg");
  assert.equal(event.status, "FAILED");
  assert.match(event.error || "", /OpenAI unavailable/);
});

test("通知家屬失敗時事件標記 FAILED", async () => {
  const notifications = new FakeNotifications("family");
  const { service } = await setup({ isFall: true, confidence: 0.9, reason: "人物倒臥" }, notifications);
  const detected = await service.processImage("camera-test", jpeg, "image/jpeg");
  const event = await service.respond(detected.id, "need_help");
  assert.equal(event?.status, "FAILED");
  assert.match(event?.error || "", /LINE family failed/);
});
