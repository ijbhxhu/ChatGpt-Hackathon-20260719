import { createHmac, timingSafeEqual } from "node:crypto";
import { Router, type Request } from "express";
import type { EventService } from "../events/event-service.js";

export function createLineWebhook(events: EventService, secret?: string) {
  const router = Router();
  router.post("/", async (req: Request, res) => {
    if (secret && !validSignature(req.body as Buffer, String(req.header("x-line-signature") || ""), secret)) return res.sendStatus(401);
    const body = JSON.parse((req.body as Buffer).toString("utf8")) as { events?: Array<{ type: string; postback?: { data: string } }> };
    for (const item of body.events || []) {
      if (item.type !== "postback" || !item.postback) continue;
      const params = new URLSearchParams(item.postback.data);
      const action = params.get("action"); const eventId = params.get("eventId");
      if (eventId && (action === "safe" || action === "need_help")) await events.respond(eventId, action);
    }
    res.sendStatus(200);
  });
  return router;
}

function validSignature(body: Buffer, signature: string, secret: string) {
  const expected = createHmac("sha256", secret).update(body).digest("base64");
  const a = Buffer.from(expected); const b = Buffer.from(signature);
  return a.length === b.length && timingSafeEqual(a, b);
}
