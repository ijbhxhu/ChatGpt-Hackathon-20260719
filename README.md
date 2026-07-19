# 守護 AI 中台

黑客松 MVP：從 MQTT 接收攝影機圖片，使用 OpenAI 判斷長輩是否疑似跌倒，並透過 LINE 詢問長輩、通知家屬。

## 本機啟動

```bash
npm install
copy .env.example .env
npm run dev
```

開啟 `.env` 中 `PORT` 指定的網址（此工作區目前為 <http://localhost:3107>）。未設定 OpenAI、LINE 或 MQTT 金鑰時，系統會以示範模式啟動，仍可上傳圖片並查看事件。

## ESP32／MQTT 流程

```text
ESP32 info / status / metadata / JPEG binary
→ mqtt://mqttgo.io:1883
→ Topics: lifepilot/device/esp32cam01/{info,status,meta,image}
→ Cloudflare MQTT Container
→ Worker 依 topic 分流；JPEG 維持 Buffer（不先轉 Base64）
→ 儲存原始 JPEG
→ 呼叫 OpenAI 前才轉 data URL／Base64
→ 建立照護事件
```

ESP32 依序發布 `meta` 後立即發布 `image`。圖片必須是「一張完整 JPEG」的單一 MQTT binary message，不要轉 Base64、不要加入 JSON 包裝。後端訂閱 `lifepilot/device/+/+`，以 `capture_id` 關聯 metadata、R2 圖片及照護事件，並驗證 JPEG 起訖 magic bytes。QoS 為 0、retain 為 false。

預設 MQTT 設定已寫入 `.env.example`。`1883` 是 MQTT over TCP，因此 Broker URL 應為 `mqtt://mqttgo.io:1883`，而不是 HTTPS URL。

## 主要 API

- `GET /api/health`：整合狀態
- `GET /api/events`：最近事件
- `POST /api/images`：上傳 JPEG／PNG 測試
- `POST /api/events/:id/respond`：模擬長輩回覆
- `POST /webhooks/line`：LINE Webhook

## 無金鑰 Demo

管理頁的「模擬安全」與「模擬跌倒」按鈕只會在未設定 OpenAI 金鑰時覆寫 AI 結果，方便展示完整流程。「模擬跌倒」後可在事件卡片點擊「我沒事」或「需要協助」；未設定 LINE 時，通知內容會輸出到後端 console。

也可用本機 JPEG 依序發布 `info → status → meta → image`，驗證與 ESP32 相同的資料路徑：

```bash
npm run mqtt:publish -- C:\path\to\test.jpg
```

執行品質檢查：

```bash
npm run check
npm test
npm run build
```

設定方式與完整 MVP 範圍請參考 [MVP_ANALYSIS.md](./MVP_ANALYSIS.md)。此系統僅提供疑似跌倒提醒，不是醫療診斷工具。

## 雲端部署

- Cloudflare Worker API：<https://elder-care-ai-hub.jira-assistant.workers.dev>
- D1：裝置、擷取紀錄與照護事件
- R2：原始 JPEG
- Cloudflare Container：常駐 MQTT subscriber
- Sites 照護儀表板：<https://lifepilot-care-dashboard.ijbhxhu.chatgpt.site>（目前僅擁有者可存取）
