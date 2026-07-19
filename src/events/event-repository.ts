import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { FallEvent, FallEventStatus } from "./event-model.js";

export class EventRepository {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`CREATE TABLE IF NOT EXISTS fall_events (
      id TEXT PRIMARY KEY, device_id TEXT NOT NULL, image_path TEXT NOT NULL,
      is_fall INTEGER NOT NULL, confidence REAL, reason TEXT NOT NULL,
      status TEXT NOT NULL, detected_at TEXT NOT NULL,
      elder_responded_at TEXT, family_notified_at TEXT, error TEXT
    )`);
  }

  create(event: FallEvent): FallEvent {
    this.db.prepare(`INSERT INTO fall_events
      (id, device_id, image_path, is_fall, confidence, reason, status, detected_at, elder_responded_at, family_notified_at, error)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(event.id, event.deviceId, event.imagePath, Number(event.isFall), event.confidence ?? null,
        event.reason, event.status, event.detectedAt, event.elderRespondedAt ?? null,
        event.familyNotifiedAt ?? null, event.error ?? null);
    return event;
  }

  find(id: string): FallEvent | undefined {
    return this.map(this.db.prepare("SELECT * FROM fall_events WHERE id = ?").get(id));
  }

  list(limit = 50): FallEvent[] {
    return this.db.prepare("SELECT * FROM fall_events ORDER BY detected_at DESC LIMIT ?")
      .all(limit).map(row => this.map(row) as FallEvent);
  }

  updateStatus(id: string, status: FallEventStatus, fields: Partial<FallEvent> = {}): FallEvent | undefined {
    this.db.prepare(`UPDATE fall_events SET status = ?, elder_responded_at = COALESCE(?, elder_responded_at),
      family_notified_at = COALESCE(?, family_notified_at), error = COALESCE(?, error) WHERE id = ?`)
      .run(status, fields.elderRespondedAt ?? null, fields.familyNotifiedAt ?? null, fields.error ?? null, id);
    return this.find(id);
  }

  private map(row: Record<string, unknown> | undefined): FallEvent | undefined {
    if (!row) return undefined;
    return {
      id: String(row.id), deviceId: String(row.device_id), imagePath: String(row.image_path),
      isFall: Boolean(row.is_fall), confidence: row.confidence == null ? undefined : Number(row.confidence),
      reason: String(row.reason), status: row.status as FallEventStatus, detectedAt: String(row.detected_at),
      elderRespondedAt: row.elder_responded_at ? String(row.elder_responded_at) : undefined,
      familyNotifiedAt: row.family_notified_at ? String(row.family_notified_at) : undefined,
      error: row.error ? String(row.error) : undefined
    };
  }
}
