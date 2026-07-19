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
  DETECTED: "疑似跌倒", NO_FALL: "狀況正常", WAITING_ELDER_RESPONSE: "等待長輩回覆",
  ELDER_SAFE: "長輩回覆平安", HELP_REQUESTED: "長輩需要協助", FAMILY_NOTIFIED: "已通知家屬", FAILED: "處理失敗"
};

const activeStatuses = new Set(["WAITING_ELDER_RESPONSE", "HELP_REQUESTED", "FAILED"]);

export default function Home() {
  const [health, setHealth] = useState<Health | null>(null);
  const [devices, setDevices] = useState<Device[]>([]);
  const [events, setEvents] = useState<FallEvent[]>([]);
  const [lineBindings, setLineBindings] = useState<LineBinding[]>([]);
  const [bindingCode, setBindingCode] = useState<BindingCode | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [largeText, setLargeText] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      const [healthResponse, eventsResponse, devicesResponse, bindingsResponse] = await Promise.all([
        fetch(`${API_BASE}/api/health`), fetch(`${API_BASE}/api/events`), fetch(`${API_BASE}/api/devices`), fetch(`${API_BASE}/api/line/bindings`)
      ]);
      if (!healthResponse.ok || !eventsResponse.ok || !devicesResponse.ok || !bindingsResponse.ok) throw new Error("照護資料暫時無法連線，請稍後再試");
      setHealth(await healthResponse.json());
      setEvents(await eventsResponse.json());
      setDevices(await devicesResponse.json());
      setLineBindings(await bindingsResponse.json());
      setLastUpdated(new Date());
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "讀取失敗");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    const saved = window.localStorage.getItem("lifepilot-large-text") === "true";
    const frame = window.requestAnimationFrame(() => setLargeText(saved));
    return () => window.cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle("largeText", largeText);
    window.localStorage.setItem("lifepilot-large-text", String(largeText));
  }, [largeText]);

  useEffect(() => {
    const initial = window.setTimeout(() => void load(), 0);
    const timer = window.setInterval(() => void load(), 10_000);
    return () => { window.clearTimeout(initial); window.clearInterval(timer); };
  }, [load]);

  const overview = useMemo(() => {
    const active = events.filter(event => activeStatuses.has(event.status));
    return {
      total: events.length,
      falls: events.filter(event => event.isFall).length,
      active: active.length,
      resolved: events.filter(event => ["NO_FALL", "ELDER_SAFE", "FAMILY_NOTIFIED"].includes(event.status)).length
    };
  }, [events]);

  const onlineDevices = devices.filter(device => device.status === "ONLINE").length;
  const careReady = health?.mqtt === "connected" && health.aiConfigured && health.lineConfigured && onlineDevices > 0;

  async function respond(id: string, action: "safe" | "need_help") {
    await fetch(`${API_BASE}/api/events/${encodeURIComponent(id)}/respond`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action })
    });
    await load();
  }

  async function createBindingCode(role: "elder" | "family") {
    const response = await fetch(`${API_BASE}/api/line/binding-codes`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ role })
    });
    if (!response.ok) { setError("無法產生 LINE 綁定碼，請稍後再試"); return; }
    setBindingCode(await response.json());
  }

  return (
    <main>
      <header className="hero">
        <div className="heroTop">
          <div className="brandLockup"><span className="brandMark" aria-hidden="true">守</span><span>LifePilot Care</span></div>
          <div className="heroControls">
            <button className="textToggle" type="button" aria-pressed={largeText} onClick={() => setLargeText(value => !value)}>
              <span aria-hidden="true">字</span>{largeText ? "標準字" : "放大文字"}
            </button>
            <button className="refreshButton" type="button" onClick={() => void load()} disabled={refreshing}>
              {refreshing ? "更新中…" : "更新資料"}
            </button>
          </div>
        </div>
        <div className="heroBody">
          <div>
            <p className="eyebrow light">家人的平安，一眼就知道</p>
            <h1>守護 AI 平台</h1>
            <p className="subtitle">攝影機持續守護，AI 協助判斷，重要狀況立即透過 LINE 通知家人。</p>
          </div>
          <div className={`carePulse ${careReady ? "ready" : "checking"}`}>
            <span className="pulseDot" aria-hidden="true" />
            <div><strong>{careReady ? "守護運作中" : "正在確認連線"}</strong><small>{careReady ? "裝置、AI 與通知皆正常" : "系統正在同步最新狀態"}</small></div>
          </div>
        </div>
      </header>

      {error && <div className="notice" role="alert"><strong>目前無法更新資料</strong><span>{error}</span></div>}

      <section className={`careSummary ${overview.active > 0 ? "needsAttention" : "stable"}`} aria-live="polite">
        <div className="summaryIcon" aria-hidden="true">{overview.active > 0 ? "!" : "✓"}</div>
        <div>
          <p className="eyebrow">現在的照護狀況</p>
          <h2>{loading ? "正在讀取最新狀況…" : overview.active > 0 ? `有 ${overview.active} 件狀況需要留意` : "目前沒有待處理的緊急狀況"}</h2>
          <p>{overview.active > 0 ? "請查看下方照護事件，並儘快確認長輩狀況。" : "系統會持續接收攝影機畫面，發現疑似跌倒時立即通知。"}</p>
        </div>
        <div className="lastUpdated"><span>最後更新</span><strong>{lastUpdated ? lastUpdated.toLocaleTimeString("zh-TW", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }) : "--:--:--"}</strong></div>
      </section>

      <section className="serviceGrid" aria-label="系統連線狀態">
        <ServiceCard icon="影" label="照護攝影機" value={onlineDevices > 0 ? `${onlineDevices} 台在線` : "等待上線"} ok={onlineDevices > 0} detail={devices[0]?.deviceId || "ESP32-CAM"} />
        <ServiceCard icon="AI" label="AI 影像判斷" value={health?.aiConfigured ? "已啟用" : "尚未啟用"} ok={Boolean(health?.aiConfigured)} detail="自動辨識疑似跌倒" />
        <ServiceCard icon="訊" label="LINE 家人通知" value={health?.lineConfigured ? "已連線" : "等待設定"} ok={Boolean(health?.lineConfigured)} detail={health?.lineConfigured ? "長輩與家屬皆可收到訊息" : "請完成帳號綁定"} />
      </section>

      <section className="stats" aria-label="事件摘要">
        <Stat label="近期照護紀錄" value={overview.total} note="最近 100 筆" />
        <Stat label="疑似跌倒紀錄" value={overview.falls} note="AI 判斷結果" alert={overview.falls > 0} />
        <Stat label="現在需要處理" value={overview.active} note={overview.active > 0 ? "請立即查看" : "目前為 0"} alert={overview.active > 0} />
        <Stat label="已完成處理" value={overview.resolved} note="已確認或已通知" />
      </section>

      <section className="eventsPanel" id="care-events">
        <div className="sectionTitle">
          <div><p className="eyebrow">照護事件</p><h2>最近發生什麼事</h2></div>
          <p>最新紀錄排在最上方。紅色代表需要關注，綠色代表已確認平安或流程已完成。</p>
        </div>
        {loading ? <div className="empty">正在同步照護事件…</div> : events.length === 0 ? <div className="empty"><strong>目前沒有事件</strong><span>收到第一張攝影機圖片後，紀錄會顯示在這裡。</span></div> :
          <div className="eventList">{events.map((event, index) => <EventCard key={event.id} event={event} featured={index === 0} respond={respond} />)}</div>}
      </section>

      <section className="linePanel">
        <div className="sectionTitle">
          <div><p className="eyebrow">LINE 家人通知</p><h2>誰會收到提醒</h2></div>
          <p>長輩收到安全確認按鈕；需要協助時，系統會再通知家屬。</p>
        </div>
        <div className="bindingGrid">
          <BindingCard role="elder" title="黃爸爸（長輩）" binding={lineBindings.find(item => item.role === "elder")} createCode={createBindingCode} />
          <BindingCard role="family" title="家屬聯絡人" binding={lineBindings.find(item => item.role === "family")} createCode={createBindingCode} />
        </div>
        {bindingCode && <div className="bindingCode" aria-live="polite"><span>請在 LINE Bot 傳送</span><strong>{bindingCode.command}</strong><button type="button" onClick={() => void navigator.clipboard.writeText(bindingCode.command)}>複製指令</button><small>{bindingCode.role === "elder" ? "長輩" : "家屬"}專用，10 分鐘內有效</small></div>}
      </section>

      <section className="devicePanel" aria-label="照護裝置">
        <div className="sectionTitle compact"><div><p className="eyebrow">照護裝置</p><h2>攝影機狀態</h2></div></div>
        {devices.length === 0 ? <p className="deviceEmpty">等待 ESP32-CAM 上線…</p> : <div className="deviceList">{devices.map(device =>
          <article className="deviceCard" key={device.deviceId}>
            <span className={`deviceSignal ${device.status === "ONLINE" ? "online" : ""}`} />
            <div><strong>{device.deviceId}</strong><small>{[device.model, device.camera, device.firmware].filter(Boolean).join(" · ") || "照護攝影機"}</small></div>
            <b>{device.status === "ONLINE" ? "正常在線" : "目前離線"}</b>
          </article>)}</div>}
        <details className="technicalDetails"><summary>查看系統技術資訊</summary><p>MQTT 主題：{health?.topicFilter || "lifepilot/device/+/+"}</p></details>
      </section>

      <footer><strong>LifePilot 守護 AI 平台</strong><span>提供疑似跌倒提醒，不作為醫療診斷用途。緊急狀況請立即聯絡 119。</span></footer>
    </main>
  );
}

function ServiceCard({ icon, label, value, ok, detail }: { icon: string; label: string; value: string; ok: boolean; detail: string }) {
  return <article className={`serviceCard ${ok ? "ok" : "warning"}`}><div className="serviceIcon" aria-hidden="true">{icon}</div><div><span>{label}</span><strong>{value}</strong><small>{detail}</small></div><b>{ok ? "正常" : "確認中"}</b></article>;
}

function BindingCard({ role, title, binding, createCode }: { role: "elder" | "family"; title: string; binding?: LineBinding; createCode: (role: "elder" | "family") => Promise<void> }) {
  return <article className="bindingCard"><div className={`avatar ${binding ? "bound" : ""}`}>{role === "elder" ? "爸" : "家"}</div><div><strong>{title}</strong><span>{binding ? `${binding.displayName || "LINE 使用者"}，已完成綁定` : "尚未綁定 LINE"}</span></div><button type="button" onClick={() => void createCode(role)}>{binding ? "重新綁定" : "開始綁定"}</button></article>;
}

function Stat({ label, value, note, alert = false }: { label: string; value: number; note: string; alert?: boolean }) {
  return <article className={`statCard ${alert ? "alert" : ""}`}><p>{label}</p><strong>{String(value).padStart(2, "0")}</strong><span>{note}</span></article>;
}

function EventCard({ event, featured, respond }: { event: FallEvent; featured: boolean; respond: (id: string, action: "safe" | "need_help") => Promise<void> }) {
  const image = `${API_BASE}${event.imageUrl}`;
  const isUrgent = activeStatuses.has(event.status) || event.status === "DETECTED";
  const isSafe = ["ELDER_SAFE", "NO_FALL", "FAMILY_NOTIFIED"].includes(event.status);
  return <article className={`eventCard ${featured ? "featured" : ""} ${isUrgent ? "urgentCard" : ""}`}>
    {/* Event images are served by the care API and must retain their exact signed source URL. */}
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img src={image} alt={`照護事件 ${event.id} 的攝影機畫面`} />
    <div className="eventBody">
      <div className="eventHeading"><span className={`status ${isUrgent ? "urgent" : isSafe ? "safe" : "neutral"}`}>{statusLabels[event.status] || event.status}</span><time>{new Date(event.detectedAt).toLocaleString("zh-TW", { hour12: false })}</time></div>
      <h3>{event.reason}</h3>
      <p className="eventMeta">照護裝置：{event.deviceId}<span>AI 信心度：{Math.round((event.confidence || 0) * 100)}%</span></p>
      {event.error && <p className="errorText">處理錯誤：{event.error}</p>}
      {event.status === "WAITING_ELDER_RESPONSE" && <div className="actions"><button type="button" onClick={() => void respond(event.id, "safe")}>確認長輩沒事</button><button className="danger" type="button" onClick={() => void respond(event.id, "need_help")}>長輩需要協助</button></div>}
    </div>
  </article>;
}
