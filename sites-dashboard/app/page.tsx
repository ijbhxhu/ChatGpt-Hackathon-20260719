"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

type Health = { ok: boolean; mqtt: string; topicFilter: string; aiConfigured: boolean; lineConfigured: boolean };
type Device = { deviceId: string; deviceType?: string; model?: string; camera?: string; firmware?: string; status: string; lastSeenAt?: string };
type FallEvent = {
  id: string; captureId?: string; deviceId: string; imageUrl: string; isFall: boolean; confidence?: number; reason: string;
  status: string; detectedAt: string; elderRespondedAt?: string; familyNotifiedAt?: string; error?: string;
};
type LineBinding = { role: "elder" | "family"; displayName?: string; boundAt: string };
type BindingCode = { role: "elder" | "family"; code: string; command: string; expiresAt: string };

const API_BASE = (
  process.env.NEXT_PUBLIC_API_BASE_URL || "https://elder-care-ai-hub.jira-assistant.workers.dev"
).replace(/\/$/, "");
const statusLabels: Record<string, string> = {
  DETECTED: "已偵測", NO_FALL: "未偵測到跌倒", WAITING_ELDER_RESPONSE: "等待長輩回覆",
  ELDER_SAFE: "長輩回覆安全", HELP_REQUESTED: "需要協助", FAMILY_NOTIFIED: "已通知家屬", FAILED: "處理失敗"
};

export default function Home() {
  const [health, setHealth] = useState<Health | null>(null);
  const [devices, setDevices] = useState<Device[]>([]);
  const [events, setEvents] = useState<FallEvent[]>([]);
  const [lineBindings, setLineBindings] = useState<LineBinding[]>([]);
  const [bindingCode, setBindingCode] = useState<BindingCode | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    if (!API_BASE) { setError("尚未設定 Cloudflare API 位址"); setLoading(false); return; }
    try {
      const [healthResponse, eventsResponse, devicesResponse, bindingsResponse] = await Promise.all([
        fetch(`${API_BASE}/api/health`), fetch(`${API_BASE}/api/events`), fetch(`${API_BASE}/api/devices`), fetch(`${API_BASE}/api/line/bindings`)
      ]);
      if (!healthResponse.ok || !eventsResponse.ok || !devicesResponse.ok || !bindingsResponse.ok) throw new Error("Cloudflare API 暫時無法連線");
      setHealth(await healthResponse.json());
      setEvents(await eventsResponse.json());
      setDevices(await devicesResponse.json());
      setLineBindings(await bindingsResponse.json());
      setError("");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "讀取失敗"); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(); const timer = window.setInterval(() => void load(), 10_000); return () => window.clearInterval(timer); }, [load]);

  const stats = useMemo(() => ({
    total: events.length,
    alerts: events.filter(event => event.isFall).length,
    waiting: events.filter(event => event.status === "WAITING_ELDER_RESPONSE").length,
    resolved: events.filter(event => ["NO_FALL", "ELDER_SAFE", "FAMILY_NOTIFIED"].includes(event.status)).length
  }), [events]);

  async function respond(id: string, action: "safe" | "need_help") {
    await fetch(`${API_BASE}/api/events/${encodeURIComponent(id)}/respond`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action }) });
    await load();
  }

  async function createBindingCode(role: "elder" | "family") {
    const response = await fetch(`${API_BASE}/api/line/binding-codes`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ role })
    });
    if (!response.ok) { setError("無法產生 LINE 綁定碼，請確認 Bot secrets 已設定"); return; }
    setBindingCode(await response.json());
  }

  return (
    <main>
      <header className="hero">
        <div className="brandMark" aria-hidden="true">守</div>
        <div><p className="eyebrow">LifePilot Care</p><h1>守護 AI 中台</h1><p className="subtitle">讓每一次異常，都有人即時關心。</p></div>
        <div className={`liveBadge ${health?.mqtt === "connected" ? "online" : ""}`}><span />{health?.mqtt === "connected" ? "即時守護中" : "連線確認中"}</div>
      </header>

      <section className="systemBar" aria-live="polite">
        <div><span className={`signal ${health?.mqtt === "connected" ? "ok" : ""}`} />MQTT {health?.mqtt === "connected" ? "已連線" : health?.mqtt || "載入中"}</div>
        <div className="topic">{health?.topicFilter || "lifepilot/device/+/+"}</div>
        <div>AI {health?.aiConfigured ? "已啟用" : "Demo"}</div><div>LINE {health?.lineConfigured ? "已啟用" : "待設定"}</div>
        <button type="button" onClick={() => void load()}>重新整理</button>
      </section>

      {error && <div className="notice">{error}</div>}

      <section className="devices" aria-label="裝置狀態">
        <div><p className="eyebrow">Devices</p><h2>照護裝置</h2></div>
        {devices.length === 0 ? <p className="deviceEmpty">等待 ESP32-CAM 上線…</p> : devices.map(device =>
          <article className="deviceCard" key={device.deviceId}>
            <span className={`deviceSignal ${device.status === "ONLINE" ? "online" : ""}`} />
            <div><strong>{device.deviceId}</strong><small>{[device.model, device.camera, device.firmware].filter(Boolean).join(" · ") || "攝影裝置"}</small></div>
            <b>{device.status === "ONLINE" ? "線上" : "離線"}</b>
          </article>)}
      </section>

      <section className="stats" aria-label="事件摘要">
        <Stat label="近期事件" value={stats.total} note="最近 100 筆" />
        <Stat label="疑似跌倒" value={stats.alerts} note="需要關注" alert={stats.alerts > 0} />
        <Stat label="等待回覆" value={stats.waiting} note="長輩確認中" alert={stats.waiting > 0} />
        <Stat label="已完成處理" value={stats.resolved} note="流程已結束" />
      </section>

      <section className="linePanel">
        <div className="sectionTitle"><div><p className="eyebrow">LINE connection</p><h2>照護關係綁定</h2></div><p>產生一次性代碼後，請本人加入 LINE Bot 並傳送綁定指令。代碼 10 分鐘後失效。</p></div>
        <div className="bindingGrid">
          <BindingCard role="elder" title="黃爸爸（長輩）" binding={lineBindings.find(item => item.role === "elder")} createCode={createBindingCode} />
          <BindingCard role="family" title="家屬聯絡人" binding={lineBindings.find(item => item.role === "family")} createCode={createBindingCode} />
        </div>
        {bindingCode && <div className="bindingCode" aria-live="polite"><span>請在 LINE Bot 傳送</span><strong>{bindingCode.command}</strong><button type="button" onClick={() => void navigator.clipboard.writeText(bindingCode.command)}>複製指令</button><small>{bindingCode.role === "elder" ? "黃爸爸" : "家屬"}專用 · 10 分鐘內有效</small></div>}
      </section>

      <section className="eventsPanel">
        <div className="sectionTitle"><div><p className="eyebrow">Care events</p><h2>照護事件</h2></div><p>ESP32-CAM 影像經 MQTT 即時送達後，由 AI 協助判斷。</p></div>
        {loading ? <div className="empty">正在同步照護事件…</div> : events.length === 0 ? <div className="empty"><strong>目前沒有事件</strong><span>收到第一張 ESP32-CAM 圖片後，紀錄會顯示在這裡。</span></div> :
          <div className="eventList">{events.map(event => <EventCard key={event.id} event={event} respond={respond} />)}</div>}
      </section>

      <footer>此系統提供「疑似跌倒提醒」，不作為醫療診斷用途。</footer>
    </main>
  );
}

function BindingCard({ role, title, binding, createCode }: { role: "elder" | "family"; title: string; binding?: LineBinding; createCode: (role: "elder" | "family") => Promise<void> }) {
  return <article className="bindingCard"><div className={`avatar ${binding ? "bound" : ""}`}>{role === "elder" ? "爸" : "家"}</div><div><strong>{title}</strong><span>{binding ? `${binding.displayName || "LINE 使用者"} · 已綁定` : "尚未綁定 LINE"}</span></div><button type="button" onClick={() => void createCode(role)}>{binding ? "重新綁定" : "開始綁定"}</button></article>;
}

function Stat({ label, value, note, alert = false }: { label: string; value: number; note: string; alert?: boolean }) {
  return <article className={`statCard ${alert ? "alert" : ""}`}><p>{label}</p><strong>{String(value).padStart(2, "0")}</strong><span>{note}</span></article>;
}

function EventCard({ event, respond }: { event: FallEvent; respond: (id: string, action: "safe" | "need_help") => Promise<void> }) {
  const image = `${API_BASE}${event.imageUrl}`;
  const isAlert = event.isFall && !["ELDER_SAFE", "NO_FALL"].includes(event.status);
  return <article className="eventCard">
    <img src={image} alt={`事件 ${event.id} 的攝影機畫面`} />
    <div className="eventBody">
      <div className="eventHeading"><span className={`status ${isAlert ? "urgent" : "safe"}`}>{statusLabels[event.status] || event.status}</span><time>{new Date(event.detectedAt).toLocaleString("zh-TW", { hour12: false })}</time></div>
      <h3>{event.reason}</h3>
      <p>裝置 {event.deviceId}{event.captureId ? ` · 擷取 ${event.captureId}` : ""} · 信心度 {Math.round((event.confidence || 0) * 100)}%</p>
      {event.error && <p className="errorText">{event.error}</p>}
      {event.status === "WAITING_ELDER_RESPONSE" && <div className="actions"><button type="button" onClick={() => void respond(event.id, "safe")}>長輩沒事</button><button className="danger" type="button" onClick={() => void respond(event.id, "need_help")}>需要協助</button></div>}
    </div>
  </article>;
}
