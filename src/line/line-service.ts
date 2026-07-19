import type { FallEvent } from "../events/event-model.js";

export interface NotificationService {
  askElderForHelp(event: FallEvent): Promise<void>;
  notifyFamily(event: FallEvent): Promise<void>;
}

export class LineService implements NotificationService {
  constructor(private readonly token: string, private readonly elderId: string, private readonly familyId: string) {}

  private async push(to: string, messages: unknown[]) {
    const response = await fetch("https://api.line.me/v2/bot/message/push", {
      method: "POST", headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ to, messages })
    });
    if (!response.ok) throw new Error(`LINE API ${response.status}: ${await response.text()}`);
  }

  askElderForHelp(event: FallEvent) {
    return this.push(this.elderId, [{ type: "template", altText: "系統偵測到您可能跌倒，是否需要協助？", template: {
      type: "confirm", text: "系統偵測到您可能跌倒，請問是否需要協助？", actions: [
        { type: "postback", label: "我沒事", data: `action=safe&eventId=${event.id}` },
        { type: "postback", label: "需要協助", data: `action=need_help&eventId=${event.id}` }
      ]
    } }]);
  }

  notifyFamily(event: FallEvent) {
    return this.push(this.familyId, [{ type: "text", text: `跌倒告警\n\n長輩表示需要協助，請儘速聯絡或前往確認。\n事件時間：${event.detectedAt}\n事件編號：${event.id}` }]);
  }
}

export class ConsoleNotificationService implements NotificationService {
  async askElderForHelp(event: FallEvent) { console.log(`[LINE demo] 詢問長輩，事件 ${event.id}`); }
  async notifyFamily(event: FallEvent) { console.log(`[LINE demo] 通知家屬，事件 ${event.id}`); }
}
