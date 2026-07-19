import OpenAI from "openai";
import type { FallDetectionResult } from "../events/event-model.js";

export interface FallDetector {
  detect(image: Buffer, mimeType: "image/jpeg" | "image/png"): Promise<FallDetectionResult>;
}

export class OpenAiFallDetector implements FallDetector {
  private readonly client: OpenAI;
  constructor(apiKey: string, private readonly model: string) { this.client = new OpenAI({ apiKey }); }

  async detect(image: Buffer, mimeType: "image/jpeg" | "image/png"): Promise<FallDetectionResult> {
    const response = await this.client.responses.create({
      model: this.model,
      input: [{ role: "user", content: [
        { type: "input_text", text: "判斷圖片中的人物是否疑似跌倒或倒臥地面。無法確定時 isFall=false。請簡短說明。" },
        { type: "input_image", image_url: `data:${mimeType};base64,${image.toString("base64")}`, detail: "low" }
      ] }],
      text: { format: { type: "json_schema", name: "fall_detection", strict: true, schema: {
        type: "object", properties: {
          isFall: { type: "boolean" }, confidence: { type: "number", minimum: 0, maximum: 1 }, reason: { type: "string" }
        }, required: ["isFall", "confidence", "reason"], additionalProperties: false
      } } }
    });
    return JSON.parse(response.output_text) as FallDetectionResult;
  }
}

export class DemoFallDetector implements FallDetector {
  async detect(): Promise<FallDetectionResult> {
    return { isFall: false, confidence: 0, reason: "尚未設定 OPENAI_API_KEY，使用示範模式" };
  }
}
