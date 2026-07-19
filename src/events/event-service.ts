import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { FallDetector } from "../ai/fall-detector.js";
import type { NotificationService } from "../line/line-service.js";
import type { FallDetectionResult, FallEvent } from "./event-model.js";
import { EventRepository } from "./event-repository.js";

export class EventService {
  constructor(private readonly repo: EventRepository, private readonly detector: FallDetector,
    private readonly notifications: NotificationService, private readonly imageDirectory: string) {}

  async processImage(deviceId: string, image: Buffer, mimeType: "image/jpeg" | "image/png", demoResult?: FallDetectionResult) {
    const id = randomUUID();
    await mkdir(this.imageDirectory, { recursive: true });
    const imagePath = join(this.imageDirectory, `${id}.${mimeType === "image/png" ? "png" : "jpg"}`);
    await writeFile(imagePath, image);
    try {
      const result = demoResult ?? await this.detector.detect(image, mimeType);
      let event = this.repo.create({ id, deviceId, imagePath, ...result,
        status: result.isFall ? "DETECTED" : "NO_FALL", detectedAt: new Date().toISOString() });
      if (result.isFall) {
        try {
          await this.notifications.askElderForHelp(event);
          event = this.repo.updateStatus(id, "WAITING_ELDER_RESPONSE")!;
        } catch (error) {
          event = this.repo.updateStatus(id, "FAILED", { error: error instanceof Error ? error.message : String(error) })!;
        }
      }
      return event;
    } catch (error) {
      return this.repo.create({ id, deviceId, imagePath, isFall: false, reason: "AI 圖片分析失敗",
        status: "FAILED", detectedAt: new Date().toISOString(), error: error instanceof Error ? error.message : String(error) });
    }
  }

  list() { return this.repo.list(); }
  find(id: string) { return this.repo.find(id); }

  async respond(id: string, action: "safe" | "need_help") {
    const event = this.repo.find(id);
    if (!event) return undefined;
    if (event.status !== "WAITING_ELDER_RESPONSE") return event;
    const now = new Date().toISOString();
    if (action === "safe") return this.repo.updateStatus(id, "ELDER_SAFE", { elderRespondedAt: now });
    let updated = this.repo.updateStatus(id, "HELP_REQUESTED", { elderRespondedAt: now })!;
    try {
      await this.notifications.notifyFamily(updated);
      updated = this.repo.updateStatus(id, "FAMILY_NOTIFIED", { familyNotifiedAt: new Date().toISOString() })!;
    } catch (error) {
      updated = this.repo.updateStatus(id, "FAILED", { error: error instanceof Error ? error.message : String(error) })!;
    }
    return updated;
  }
}
