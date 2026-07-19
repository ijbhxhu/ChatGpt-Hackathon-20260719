import { Buffer } from "node:buffer";
import { Container, getContainer } from "@cloudflare/containers";
import { env as runtimeEnv, waitUntil } from "cloudflare:workers";

export { ContainerProxy } from "@cloudflare/containers";

type FallStatus = "DETECTED" | "NO_FALL" | "WAITING_ELDER_RESPONSE" | "ELDER_SAFE" | "HELP_REQUESTED" | "FAMILY_NOTIFIED" | "FAILED";
type Detection = { isFall: boolean; confidence: number; reason: string };
type TopicKind = "info" | "status" | "meta" | "image";
type TopicRoute = { deviceId: string; kind: TopicKind };
type LineRole = "elder" | "family";
type EventResponseResult = { found: boolean; accepted: boolean; status?: FallStatus };

const ELDER_RESPONSE_TIMEOUT_MS = 5_000;

export class MqttContainer extends Container<Env> {
  defaultPort = 8080;
  requiredPorts = [8080];
  sleepAfter = "1h";
  enableInternet = true;
  envVars: Record<string, string> = {
    MQTT_BROKER_URL: runtimeEnv.MQTT_BROKER_URL,
    MQTT_TOPIC_FILTER: runtimeEnv.MQTT_TOPIC_FILTER,
    INGEST_URL: "http://ingest.internal/internal/ingest"
  };

  override async onActivityExpired() {
    this.renewActivityTimeout();
  }

  override onError(error: unknown) {
    console.error(JSON.stringify({ event: "mqtt_container_error", error: String(error) }));
  }
}

MqttContainer.outboundByHost = {
  "ingest.internal": async (request, env) => handleIngest(request, env)
};

async function ensureMqttContainer(env: Env) {
  const container = getContainer(env.MQTT_CONTAINER, "esp32cam01-singleton");
  await container.startAndWaitForPorts({
    ports: [8080],
    startOptions: {
      envVars: {
        MQTT_BROKER_URL: env.MQTT_BROKER_URL,
        MQTT_TOPIC_FILTER: env.MQTT_TOPIC_FILTER,
        INGEST_URL: "http://ingest.internal/internal/ingest"
      }
    },
    cancellationOptions: { portReadyTimeoutMS: 30_000 }
  });
  return container;
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return cors(new Response(null, { status: 204 }), env);
    try {
      if (url.pathname === "/api/health" && request.method === "GET") {
        const db = await env.DB.prepare("SELECT 1 AS ok").first<{ ok: number }>();
        let mqtt = "starting";
        try {
          const container = await ensureMqttContainer(env);
          const response = await container.fetch(new Request("http://container/health"));
          mqtt = response.ok ? ((await response.json()) as { mqtt: string }).mqtt : "error";
        } catch (error) {
          mqtt = "error";
          console.error(JSON.stringify({ event: "container_health_failed", error: String(error) }));
        }
        return json({ ok: db?.ok === 1, mqtt, topicFilter: env.MQTT_TOPIC_FILTER, aiConfigured: Boolean(env.OPENAI_API_KEY), lineConfigured: await lineConfigured(env) }, env);
      }
      if (url.pathname === "/api/container/start" && request.method === "POST") {
        const container = await ensureMqttContainer(env);
        const state = await container.getState();
        return json({ ok: true, state }, env);
      }
      if (url.pathname === "/api/events" && request.method === "GET") return listEvents(env);
      if (url.pathname === "/api/devices" && request.method === "GET") return listDevices(env);
      if (url.pathname === "/api/line/bindings" && request.method === "GET") return listLineBindings(env);
      if (url.pathname === "/api/line/binding-codes" && request.method === "POST") return createLineBindingCode(request, env);
      if (url.pathname.startsWith("/api/images/") && request.method === "GET") return getImage(url.pathname.slice(12), env);
      if (url.pathname === "/webhooks/line" && request.method === "POST") return handleLineWebhook(request, env, ctx);
      const responseMatch = url.pathname.match(/^\/api\/events\/([^/]+)\/respond$/);
      if (responseMatch && request.method === "POST") return handleManualResponse(request, decodeURIComponent(responseMatch[1]!), env);
      return json({ error: "Not found" }, env, 404);
    } catch (error) {
      console.error(JSON.stringify({ event: "request_failed", path: url.pathname, error: String(error) }));
      return json({ error: "Internal server error" }, env, 500);
    }
  },

  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(ensureMqttContainer(env).then(() => undefined).catch(error => {
      console.error(JSON.stringify({ event: "container_keepalive_failed", error: String(error) }));
    }));
  }
} satisfies ExportedHandler<Env>;

async function handleIngest(request: Request, env: Env): Promise<Response> {
  const topic = parseTopic(request.headers.get("x-mqtt-topic"));
  if (!topic) return new Response("Invalid MQTT topic", { status: 400 });
  if (topic.kind === "info") return handleDeviceInfo(request, topic.deviceId, env);
  if (topic.kind === "status") return handleDeviceStatus(request, topic.deviceId, env);
  if (topic.kind === "meta") return handleCaptureMeta(request, topic.deviceId, env);
  return handleImage(request, topic.deviceId, env);
}

function parseTopic(value: string | null): TopicRoute | null {
  const match = value?.match(/^lifepilot\/device\/([A-Za-z0-9_-]+)\/(info|status|meta|image)$/);
  return match ? { deviceId: match[1]!, kind: match[2]! as TopicKind } : null;
}

async function handleDeviceInfo(request: Request, deviceId: string, env: Env) {
  const body = await readJson<Record<string, unknown>>(request);
  if (!body || body.device_id !== deviceId) return new Response("Invalid device info", { status: 400 });
  const now = new Date().toISOString();
  await env.DB.prepare(`INSERT INTO devices
    (device_id, device_type, model, camera, firmware, status, last_seen_at, info_updated_at)
    VALUES (?, ?, ?, ?, ?, 'ONLINE', ?, ?)
    ON CONFLICT(device_id) DO UPDATE SET
      device_type = excluded.device_type, model = excluded.model, camera = excluded.camera,
      firmware = excluded.firmware, status = 'ONLINE', last_seen_at = excluded.last_seen_at,
      info_updated_at = excluded.info_updated_at`)
    .bind(deviceId, stringValue(body.device_type), stringValue(body.model), stringValue(body.camera), stringValue(body.firmware), now, now).run();
  return json({ accepted: true, kind: "info", deviceId }, env, 202);
}

async function handleDeviceStatus(request: Request, deviceId: string, env: Env) {
  const status = (await request.text()).trim().toUpperCase();
  if (status !== "ONLINE" && status !== "OFFLINE") return new Response("Invalid device status", { status: 400 });
  const now = new Date().toISOString();
  await env.DB.prepare(`INSERT INTO devices (device_id, status, last_seen_at)
    VALUES (?, ?, ?)
    ON CONFLICT(device_id) DO UPDATE SET status = excluded.status, last_seen_at = excluded.last_seen_at`)
    .bind(deviceId, status, now).run();
  return json({ accepted: true, kind: "status", deviceId, status }, env, 202);
}

async function handleCaptureMeta(request: Request, deviceId: string, env: Env) {
  const body = await readJson<Record<string, unknown>>(request);
  const captureId = stringValue(body?.capture_id);
  const capturedAt = stringValue(body?.timestamp);
  if (!body || body.device_id !== deviceId || !captureId || !capturedAt || body.image_format !== "jpeg" || body.transport !== "binary") {
    return new Response("Invalid capture metadata", { status: 400 });
  }
  const now = new Date().toISOString();
  await ensureDevice(env, deviceId, now);
  const result = await env.DB.prepare(`INSERT INTO captures
    (capture_id, device_id, captured_at, received_at, image_format, transport, status)
    VALUES (?, ?, ?, ?, 'jpeg', 'binary', 'META_RECEIVED')
    ON CONFLICT(capture_id) DO NOTHING`)
    .bind(captureId, deviceId, capturedAt, now).run();
  return json({ accepted: true, kind: "meta", deviceId, captureId, duplicate: result.meta.changes === 0 }, env, 202);
}

async function handleImage(request: Request, deviceId: string, env: Env): Promise<Response> {
  const mimeType = request.headers.get("content-type")?.split(";")[0];
  if (mimeType !== "image/jpeg") return new Response("Unsupported image", { status: 415 });
  const declaredSize = Number(request.headers.get("content-length") || 0);
  if (declaredSize > 10 * 1024 * 1024) return new Response("Image too large", { status: 413 });
  const image = await request.arrayBuffer();
  if (!image.byteLength || image.byteLength > 10 * 1024 * 1024 || !validMagicBytes(image, mimeType)) return new Response("Invalid image", { status: 400 });

  const receivedAt = new Date().toISOString();
  await ensureDevice(env, deviceId, receivedAt);
  let capture = await env.DB.prepare(`SELECT capture_id AS captureId, captured_at AS capturedAt
    FROM captures WHERE device_id = ? AND status = 'META_RECEIVED'
    ORDER BY received_at ASC LIMIT 1`).bind(deviceId).first<{ captureId: string; capturedAt: string | null }>();
  if (!capture) {
    capture = { captureId: `orphan-${crypto.randomUUID()}`, capturedAt: receivedAt };
    await env.DB.prepare(`INSERT INTO captures
      (capture_id, device_id, captured_at, received_at, image_format, transport, status, error)
      VALUES (?, ?, ?, ?, 'jpeg', 'binary', 'META_RECEIVED', 'Image arrived without metadata')`)
      .bind(capture.captureId, deviceId, receivedAt, receivedAt).run();
  }

  const id = crypto.randomUUID();
  const detectedAt = capture.capturedAt || receivedAt;
  const imageKey = `devices/${deviceId}/${capture.captureId}.jpg`;
  await env.IMAGES.put(imageKey, image, {
    httpMetadata: { contentType: mimeType },
    customMetadata: { eventId: id, deviceId, captureId: capture.captureId }
  });
  await env.DB.prepare("UPDATE captures SET image_key = ?, status = 'IMAGE_STORED', error = NULL WHERE capture_id = ?")
    .bind(imageKey, capture.captureId).run();

  let detection: Detection;
  try {
    detection = await detectFall(image, mimeType, env);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await insertEvent(env, { id, captureId: capture.captureId, deviceId, imageKey, mimeType, isFall: false, confidence: 0, reason: "AI 圖片分析失敗", status: "FAILED", detectedAt, error: message });
    await env.DB.prepare("UPDATE captures SET status = 'ANALYSIS_FAILED', error = ? WHERE capture_id = ?").bind(message, capture.captureId).run();
    return json({ id, captureId: capture.captureId, status: "FAILED", error: message }, env, 201);
  }

  let status: FallStatus = detection.isFall ? "DETECTED" : "NO_FALL";
  await insertEvent(env, { id, captureId: capture.captureId, deviceId, imageKey, mimeType, ...detection, status, detectedAt });
  await env.DB.prepare("UPDATE captures SET status = 'ANALYZED', error = NULL WHERE capture_id = ?").bind(capture.captureId).run();
  if (detection.isFall && await lineConfigured(env)) {
    try {
      await askElder(env, id);
      status = "WAITING_ELDER_RESPONSE";
      await updateStatus(env, id, status);
      waitUntil(escalateUnansweredEvent(env, id, detectedAt).catch(error => {
        console.error(JSON.stringify({ event: "elder_response_timeout_failed", eventId: id, error: String(error) }));
      }));
    } catch (error) {
      status = "FAILED";
      await updateStatus(env, id, status, { error: String(error) });
    }
  }
  return json({ id, captureId: capture.captureId, status, ...detection }, env, 201);
}

async function ensureDevice(env: Env, deviceId: string, now: string) {
  await env.DB.prepare(`INSERT INTO devices (device_id, status, last_seen_at) VALUES (?, 'ONLINE', ?)
    ON CONFLICT(device_id) DO UPDATE SET status = 'ONLINE', last_seen_at = excluded.last_seen_at`)
    .bind(deviceId, now).run();
}

async function readJson<T>(request: Request): Promise<T | null> {
  try { return await request.json<T>(); } catch { return null; }
}

function stringValue(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

async function detectFall(image: ArrayBuffer, mimeType: string, env: Env): Promise<Detection> {
  if (!env.OPENAI_API_KEY) return { isFall: false, confidence: 0, reason: "尚未設定 OPENAI_API_KEY，使用示範模式" };
  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.OPENAI_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: env.OPENAI_MODEL,
      input: [{ role: "user", content: [
        { type: "input_text", text: "判斷圖片中的人物是否疑似跌倒或倒臥地面。無法確定時 isFall=false，請簡短說明。" },
        { type: "input_image", image_url: `data:${mimeType};base64,${Buffer.from(image).toString("base64")}`, detail: "low" }
      ] }],
      text: { format: { type: "json_schema", name: "fall_detection", strict: true, schema: {
        type: "object", properties: { isFall: { type: "boolean" }, confidence: { type: "number", minimum: 0, maximum: 1 }, reason: { type: "string" } },
        required: ["isFall", "confidence", "reason"], additionalProperties: false
      } } }
    })
  });
  if (!response.ok) throw new Error(`OpenAI ${response.status}`);
  const body = await response.json() as { output_text?: string; output?: Array<{ content?: Array<{ type?: string; text?: string }> }> };
  const outputText = body.output_text || body.output?.flatMap(item => item.content || []).find(item => item.type === "output_text")?.text;
  if (!outputText) throw new Error("OpenAI response missing output text");
  return JSON.parse(outputText) as Detection;
}

type EventInsert = Detection & { id: string; captureId: string; deviceId: string; imageKey: string; mimeType: string; status: FallStatus; detectedAt: string; error?: string };
async function insertEvent(env: Env, event: EventInsert) {
  await env.DB.prepare(`INSERT INTO fall_events
    (id, capture_id, device_id, image_key, mime_type, is_fall, confidence, reason, status, detected_at, error)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(event.id, event.captureId, event.deviceId, event.imageKey, event.mimeType, Number(event.isFall), event.confidence, event.reason, event.status, event.detectedAt, event.error || null).run();
}

async function listEvents(env: Env) {
  const result = await env.DB.prepare(`SELECT id, capture_id AS captureId, device_id AS deviceId, image_key AS imageKey, is_fall AS isFall,
    confidence, reason, status, detected_at AS detectedAt, elder_responded_at AS elderRespondedAt,
    family_notified_at AS familyNotifiedAt, error FROM fall_events ORDER BY detected_at DESC LIMIT 100`).all();
  return json(result.results.map(row => ({ ...row, isFall: Boolean(row.isFall), imageUrl: `/api/images/${encodeURIComponent(String(row.imageKey))}` })), env);
}

async function listDevices(env: Env) {
  const result = await env.DB.prepare(`SELECT device_id AS deviceId, device_type AS deviceType, model, camera,
    firmware, status, last_seen_at AS lastSeenAt, info_updated_at AS infoUpdatedAt
    FROM devices ORDER BY device_id`).all();
  return json(result.results, env);
}

async function getImage(encodedKey: string, env: Env) {
  const object = await env.IMAGES.get(decodeURIComponent(encodedKey));
  if (!object) return new Response("Not found", { status: 404 });
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("etag", object.httpEtag);
  headers.set("cache-control", "private, max-age=300");
  return new Response(object.body, { headers });
}

async function handleManualResponse(request: Request, id: string, env: Env) {
  const body = await request.json<{ action?: string }>();
  if (body.action !== "safe" && body.action !== "need_help") return json({ error: "Invalid action" }, env, 400);
  return applyResponse(id, body.action, env);
}

type LineWebhookEvent = {
  type: string;
  source?: { userId?: string };
  replyToken?: string;
  message?: { type?: string; text?: string };
  postback?: { data: string };
};

async function handleLineWebhook(request: Request, env: Env, ctx: ExecutionContext) {
  const raw = await request.arrayBuffer();
  if (!env.LINE_CHANNEL_SECRET || !await validLineSignature(raw, request.headers.get("x-line-signature") || "", env.LINE_CHANNEL_SECRET)) return new Response("Unauthorized", { status: 401 });
  const body = JSON.parse(new TextDecoder().decode(raw)) as { events?: LineWebhookEvent[] };
  for (const event of body.events || []) {
    if (event.type === "message" && event.message?.type === "text" && event.source?.userId && event.replyToken) {
      const match = event.message.text?.trim().match(/^綁定\s+([A-Z0-9]{6})$/i);
      if (match) ctx.waitUntil(bindLineAccount(match[1]!.toUpperCase(), event.source.userId, event.replyToken, env));
      continue;
    }
    if (event.type === "postback" && event.postback) {
      const params = new URLSearchParams(event.postback.data);
      const id = params.get("eventId"); const action = params.get("action");
      if (id && (action === "safe" || action === "need_help")) {
        ctx.waitUntil(handleLinePostback(id, action, event.replyToken, env));
      }
    }
  }
  return new Response("OK");
}

async function listLineBindings(env: Env) {
  const result = await env.DB.prepare(`SELECT role, display_name AS displayName, bound_at AS boundAt
    FROM line_account_bindings ORDER BY role`).all();
  return json(result.results, env);
}

async function createLineBindingCode(request: Request, env: Env) {
  if (!env.LINE_CHANNEL_ACCESS_TOKEN || !env.LINE_CHANNEL_SECRET) return json({ error: "LINE Bot 尚未設定" }, env, 503);
  const body = await readJson<{ role?: string }>(request);
  if (body?.role !== "elder" && body?.role !== "family") return json({ error: "Invalid role" }, env, 400);
  const code = randomBindingCode();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 10 * 60_000).toISOString();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM line_binding_codes WHERE role = ? AND used_at IS NULL").bind(body.role),
    env.DB.prepare(`INSERT INTO line_binding_codes (code, role, expires_at, created_at)
      VALUES (?, ?, ?, ?)`).bind(code, body.role, expiresAt, now.toISOString())
  ]);
  return json({ code, role: body.role, command: `綁定 ${code}`, expiresAt }, env, 201);
}

async function bindLineAccount(code: string, lineUserId: string, replyToken: string, env: Env) {
  const bindingCode = await env.DB.prepare(`SELECT role FROM line_binding_codes
    WHERE code = ? AND used_at IS NULL AND expires_at > ?`).bind(code, new Date().toISOString()).first<{ role: LineRole }>();
  if (!bindingCode) {
    await lineReply(env, replyToken, "綁定碼無效或已過期，請回到守護 AI 中台重新產生。");
    return;
  }
  const profile = await getLineProfile(env, lineUserId);
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM line_account_bindings WHERE line_user_id = ? AND role <> ?").bind(lineUserId, bindingCode.role),
    env.DB.prepare(`INSERT INTO line_account_bindings (role, line_user_id, display_name, bound_at, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(role) DO UPDATE SET line_user_id = excluded.line_user_id,
        display_name = excluded.display_name, bound_at = excluded.bound_at, updated_at = excluded.updated_at`)
      .bind(bindingCode.role, lineUserId, profile.displayName, now, now),
    env.DB.prepare("UPDATE line_binding_codes SET used_at = ? WHERE code = ? AND used_at IS NULL").bind(now, code)
  ]);
  const roleLabel = bindingCode.role === "elder" ? "長輩（黃爸爸）" : "家屬";
  await lineReply(env, replyToken, `綁定成功！${profile.displayName} 已設為${roleLabel}，守護提醒將透過此 LINE 帳號傳送。`);
}

function randomBindingCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(bytes, value => alphabet[value % alphabet.length]).join("");
}

async function getLineProfile(env: Env, userId: string) {
  const response = await fetch(`https://api.line.me/v2/bot/profile/${encodeURIComponent(userId)}`, {
    headers: { Authorization: `Bearer ${env.LINE_CHANNEL_ACCESS_TOKEN}` }
  });
  if (!response.ok) return { displayName: "LINE 使用者" };
  return response.json<{ displayName: string }>();
}

async function lineReply(env: Env, replyToken: string, text: string) {
  const response = await fetch("https://api.line.me/v2/bot/message/reply", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.LINE_CHANNEL_ACCESS_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ replyToken, messages: [{ type: "text", text }] })
  });
  if (!response.ok) throw new Error(`LINE reply ${response.status}`);
}

async function handleLinePostback(id: string, action: "safe" | "need_help", replyToken: string | undefined, env: Env) {
  const result = await respondToEvent(id, action, env);
  if (!result.found) {
    if (replyToken) await lineReply(env, replyToken, "找不到這筆照護事件，請聯絡照護人員確認。");
    return;
  }
  if (!result.accepted) {
    if (replyToken) await lineReply(env, replyToken, "這筆照護事件已處理完成，無需重複操作。");
    return;
  }
  if (!replyToken) return;
  if (result.status === "FAILED") {
    await lineReply(env, replyToken, "處理失敗，請稍後再試或直接聯絡家屬。");
    return;
  }
  await lineReply(env, replyToken, action === "safe"
    ? "已收到您回覆「我沒事」，本次提醒已結束。"
    : "已收到您回覆「需要協助」，系統已通知家屬。");
}

async function applyResponse(id: string, action: "safe" | "need_help", env: Env) {
  const result = await respondToEvent(id, action, env);
  if (!result.found) return json({ error: "Event not found" }, env, 404);
  return json({ id, status: result.status, accepted: result.accepted }, env, result.status === "FAILED" ? 502 : 200);
}

async function respondToEvent(id: string, action: "safe" | "need_help", env: Env): Promise<EventResponseResult> {
  const event = await env.DB.prepare("SELECT status, detected_at AS detectedAt FROM fall_events WHERE id = ?")
    .bind(id).first<{ status: FallStatus; detectedAt: string }>();
  if (!event) return { found: false, accepted: false };
  if (event.status !== "WAITING_ELDER_RESPONSE") return { found: true, accepted: false, status: event.status };

  const now = new Date().toISOString();
  if (action === "safe") {
    const accepted = await updateStatusIfWaiting(env, id, "ELDER_SAFE", { elderRespondedAt: now });
    return accepted
      ? { found: true, accepted: true, status: "ELDER_SAFE" }
      : { found: true, accepted: false, status: await currentStatus(env, id) };
  }

  const accepted = await updateStatusIfWaiting(env, id, "HELP_REQUESTED", { elderRespondedAt: now });
  if (!accepted) return { found: true, accepted: false, status: await currentStatus(env, id) };
  try {
    await notifyFamily(env, id, event.detectedAt);
    await updateStatus(env, id, "FAMILY_NOTIFIED", { familyNotifiedAt: new Date().toISOString() });
    return { found: true, accepted: true, status: "FAMILY_NOTIFIED" };
  } catch (error) {
    await updateStatus(env, id, "FAILED", { error: String(error) });
    return { found: true, accepted: true, status: "FAILED" };
  }
}

async function escalateUnansweredEvent(env: Env, id: string, detectedAt: string) {
  await scheduler.wait(ELDER_RESPONSE_TIMEOUT_MS);
  const accepted = await updateStatusIfWaiting(env, id, "HELP_REQUESTED");
  if (!accepted) return;

  try {
    await notifyFamilyNoResponse(env, id, detectedAt);
    await updateStatus(env, id, "FAMILY_NOTIFIED", { familyNotifiedAt: new Date().toISOString() });
  } catch (error) {
    await updateStatus(env, id, "FAILED", { error: String(error) });
  }
}

async function currentStatus(env: Env, id: string) {
  const event = await env.DB.prepare("SELECT status FROM fall_events WHERE id = ?")
    .bind(id).first<{ status: FallStatus }>();
  return event?.status;
}

async function updateStatusIfWaiting(env: Env, id: string, status: FallStatus, fields: { elderRespondedAt?: string } = {}) {
  const result = await env.DB.prepare(`UPDATE fall_events SET status = ?,
    elder_responded_at = COALESCE(?, elder_responded_at), error = NULL
    WHERE id = ? AND status = 'WAITING_ELDER_RESPONSE'`)
    .bind(status, fields.elderRespondedAt || null, id).run();
  return result.meta.changes > 0;
}

async function updateStatus(env: Env, id: string, status: FallStatus, fields: { elderRespondedAt?: string; familyNotifiedAt?: string; error?: string } = {}) {
  await env.DB.prepare(`UPDATE fall_events SET status = ?, elder_responded_at = COALESCE(?, elder_responded_at),
    family_notified_at = COALESCE(?, family_notified_at), error = COALESCE(?, error) WHERE id = ?`)
    .bind(status, fields.elderRespondedAt || null, fields.familyNotifiedAt || null, fields.error || null, id).run();
}

async function askElder(env: Env, eventId: string) {
  const userId = await lineRecipient(env, "elder");
  if (!userId) throw new Error("尚未綁定長輩 LINE 帳號");
  return linePush(env, userId, [{ type: "template", altText: "系統偵測到您可能跌倒，是否需要協助？", template: {
    type: "confirm", text: "系統偵測到您可能跌倒，請問是否需要協助？", actions: [
      { type: "postback", label: "我沒事", data: `action=safe&eventId=${eventId}`, displayText: "我沒事" },
      { type: "postback", label: "需要協助", data: `action=need_help&eventId=${eventId}`, displayText: "我需要協助" }
    ]
  } }]);
}

async function notifyFamily(env: Env, eventId: string, detectedAt: string) {
  const userId = await lineRecipient(env, "family");
  if (!userId) throw new Error("尚未綁定家屬 LINE 帳號");
  return linePush(env, userId, [{ type: "text", text: `跌倒告警\n\n長輩表示需要協助，請儘速聯絡或前往確認。\n事件時間：${detectedAt}\n事件編號：${eventId}` }]);
}

async function notifyFamilyNoResponse(env: Env, eventId: string, detectedAt: string) {
  const userId = await lineRecipient(env, "family");
  if (!userId) throw new Error("尚未綁定家屬 LINE 帳號");
  return linePush(env, userId, [{ type: "text", text: `跌倒告警\n\n系統偵測到疑似跌倒，長輩在 5 秒內沒有回覆。\n請立即聯絡或前往確認。\n事件時間：${detectedAt}\n事件編號：${eventId}` }]);
}

async function linePush(env: Env, to: string, messages: unknown[]) {
  const response = await fetch("https://api.line.me/v2/bot/message/push", {
    method: "POST", headers: { Authorization: `Bearer ${env.LINE_CHANNEL_ACCESS_TOKEN}`, "Content-Type": "application/json" }, body: JSON.stringify({ to, messages })
  });
  if (!response.ok) throw new Error(`LINE ${response.status}`);
}

async function lineRecipient(env: Env, role: LineRole) {
  const binding = await env.DB.prepare("SELECT line_user_id AS lineUserId FROM line_account_bindings WHERE role = ?")
    .bind(role).first<{ lineUserId: string }>();
  return binding?.lineUserId || (role === "elder" ? env.ELDER_LINE_USER_ID : env.FAMILY_LINE_USER_ID) || null;
}

async function lineConfigured(env: Env) {
  if (!env.LINE_CHANNEL_ACCESS_TOKEN || !env.LINE_CHANNEL_SECRET) return false;
  const [elder, family] = await Promise.all([lineRecipient(env, "elder"), lineRecipient(env, "family")]);
  return Boolean(elder && family);
}

async function validLineSignature(body: ArrayBuffer, signature: string, secret: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const expected = new Uint8Array(await crypto.subtle.sign("HMAC", key, body));
  const actual = Uint8Array.from(atob(signature), char => char.charCodeAt(0));
  if (expected.length !== actual.length) return false;
  let difference = 0; for (let i = 0; i < expected.length; i++) difference |= expected[i]! ^ actual[i]!;
  return difference === 0;
}

function validMagicBytes(image: ArrayBuffer, mimeType: string) {
  const bytes = new Uint8Array(image);
  return mimeType === "image/jpeg" && bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8
    && bytes[bytes.length - 2] === 0xff && bytes[bytes.length - 1] === 0xd9;
}

function json(value: unknown, env: Env, status = 200) {
  return cors(Response.json(value, { status }), env);
}

function cors(response: Response, env: Env) {
  const headers = new Headers(response.headers);
  headers.set("access-control-allow-origin", env.DASHBOARD_ORIGIN);
  headers.set("access-control-allow-methods", "GET, POST, OPTIONS");
  headers.set("access-control-allow-headers", "content-type");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
