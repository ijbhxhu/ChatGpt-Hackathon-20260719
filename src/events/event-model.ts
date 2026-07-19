export const eventStatuses = [
  "DETECTED", "NO_FALL", "WAITING_ELDER_RESPONSE", "ELDER_SAFE",
  "HELP_REQUESTED", "FAMILY_NOTIFIED", "FAILED"
] as const;

export type FallEventStatus = typeof eventStatuses[number];

export interface FallEvent {
  id: string;
  deviceId: string;
  imagePath: string;
  isFall: boolean;
  confidence?: number;
  reason: string;
  status: FallEventStatus;
  detectedAt: string;
  elderRespondedAt?: string;
  familyNotifiedAt?: string;
  error?: string;
}

export interface FallDetectionResult {
  isFall: boolean;
  confidence?: number;
  reason: string;
}
