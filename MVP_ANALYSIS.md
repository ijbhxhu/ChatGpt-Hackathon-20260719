# 長輩跌倒偵測與 LINE 通知 AI 中台 — Hackathon MVP 分析

## 1. 文件目的

本文件定義本次黑客松要完成的快速 MVP。

系統會從 MQTT 訂閱取得攝影機圖片，呼叫 OpenAI 圖像模型判斷長輩是否疑似跌倒。若判斷為疑似跌倒，系統會透過 LINE 詢問長輩是否需要協助；長輩點選「需要協助」後，系統再通知家屬。

本次目標是先讓完整流程實際可用，不追求正式產品所需的高可用、多租戶、複雜例外處理或醫療級準確度。暫不實作的功能會預留接口。

現有的 `tmp/index.html` 可作為 MQTT 連線、Topic 訂閱、圖片接收、圖片顯示及 AI 圖片呼叫的參考原型，但新 MVP 從黑客松開始時間重新建立，不假設該檔案已是正式系統模組。

## 2. MVP 目標

完成以下端到端流程：

1. 後端連接 MQTT Broker。
2. 訂閱指定 Topic。
3. 從 MQTT payload 取得一張 JPEG 或 PNG 圖片。
4. 將圖片送到 OpenAI API。
5. 取得結構化的跌倒判斷結果。
6. 若沒有疑似跌倒，記錄結果並結束。
7. 若疑似跌倒，建立事件並發送 LINE 訊息給長輩。
8. 訊息提供「我沒事」及「需要協助」兩個按鈕。
9. LINE Webhook 接收長輩的按鈕選擇。
10. 若選擇「需要協助」，發送 LINE 訊息給家屬。
11. 若選擇「我沒事」，將事件標記為已關閉。

## 3. 核心流程

```mermaid
flowchart TD
    A[攝影機或測試程式] -->|發布圖片| B[MQTT Broker]
    B -->|訂閱 Topic| C[AI 中台]
    C --> D[驗證並保存圖片]
    D --> E[呼叫 OpenAI 圖像 API]
    E --> F{是否疑似跌倒}
    F -->|否| G[記錄結果並結束]
    F -->|是| H[建立跌倒事件]
    H --> I[LINE 詢問長輩]
    I --> J{長輩選擇}
    J -->|我沒事| K[關閉事件]
    J -->|需要協助| L[LINE 通知家屬]
    L --> M[事件標記為已通知家屬]
```

## 4. MVP 系統組成

### 4.1 MQTT Subscriber

責任：

- 連接 MQTT Broker。
- 訂閱一個設定好的 Topic。
- 將每一則 MQTT 訊息視為一張完整圖片。
- 把圖片及 Topic 交給跌倒偵測服務。

MVP 假設：

- 發送端一次發布一張完整圖片。
- 暫不處理自訂分片協議。
- 暫不處理離線訊息補送。
- 暫不實作複雜的自動重連策略，先使用 MQTT Client 內建重連能力。

建議 Topic：

```text
elder-care/{deviceId}/image
```

MVP 可先固定成：

```text
elder-care/camera-001/image
```

### 4.2 Fall Detector

責任：

- 接收圖片 Buffer 與 MIME type。
- 呼叫 OpenAI 圖像 API。
- 要求模型輸出固定 JSON。
- 將回傳結果轉換成系統內部的判斷物件。

預期結果：

```json
{
  "isFall": true,
  "confidence": 0.86,
  "reason": "人物倒臥於地面"
}
```

建議提示詞方向：

```text
請判斷圖片中的人物是否疑似跌倒或倒臥在地面。
只輸出指定 JSON，不要輸出其他文字。
無法確定時，isFall 應為 false，並在 reason 說明原因。
```

MVP 只分析單張圖片。連續影格、姿態辨識及二次模型確認先保留接口。

### 4.3 Event Service

責任：

- 為每一次疑似跌倒建立唯一事件 ID。
- 保存 AI 判斷結果。
- 根據 LINE 回覆更新事件狀態。
- 提供 LINE 通知所需資料。

MVP 狀態：

```text
DETECTED
WAITING_ELDER_RESPONSE
ELDER_SAFE
HELP_REQUESTED
FAMILY_NOTIFIED
FAILED
```

狀態流程：

```text
DETECTED
  -> WAITING_ELDER_RESPONSE
      -> ELDER_SAFE
      -> HELP_REQUESTED
          -> FAMILY_NOTIFIED
```

### 4.4 LINE Messaging Service

責任：

- 發送確認訊息給長輩。
- 發送告警訊息給家屬。
- 隱藏 LINE API 呼叫細節，讓其他模組只呼叫服務方法。

預留方法：

```ts
askElderForHelp(event): Promise<void>
notifyFamily(event): Promise<void>
```

長輩收到的訊息：

```text
系統偵測到您可能跌倒，請問是否需要協助？

[我沒事] [需要協助]
```

按鈕使用 LINE postback action，並攜帶：

```text
action=safe&eventId={eventId}
action=need_help&eventId={eventId}
```

家屬收到的訊息：

```text
跌倒告警

長輩表示需要協助，請儘速聯絡或前往確認。
事件時間：{detectedAt}
事件編號：{eventId}
```

### 4.5 LINE Webhook

責任：

- 提供公開 HTTPS endpoint 接收 LINE postback event。
- 驗證 LINE Webhook 簽章。
- 解析 `eventId` 與 `action`。
- 呼叫 Event Service 更新狀態。
- 當 action 為 `need_help` 時呼叫 `notifyFamily()`。

建議 endpoint：

```text
POST /webhooks/line
```

### 4.6 簡易管理／測試頁面

現有 `tmp/index.html` 可作為參考，MVP 頁面只需要：

- 顯示 MQTT 連線狀態。
- 顯示最近收到的圖片。
- 顯示 AI 判斷結果。
- 顯示 LINE 發送狀態。
- 顯示最近事件紀錄。
- 提供手動上傳圖片測試功能。

管理頁面不是主要流程的執行主體。即使瀏覽器關閉，後端仍應繼續訂閱 MQTT。

## 5. 建議技術架構

為了快速完成，建議採用單一後端應用，不拆微服務：

```text
Web UI
   |
   v
MVP Backend
   |- MQTT Subscriber
   |- OpenAI Fall Detector
   |- Event Service
   |- LINE Messaging Service
   |- LINE Webhook
   |- SQLite
   `- Local Image Storage
```

可選技術：

- Runtime：Node.js + TypeScript
- Web Framework：Express 或 Fastify
- MQTT Client：mqtt.js
- AI：OpenAI API
- LINE：LINE Messaging API
- Database：SQLite
- 圖片：本機 `data/images` 目錄
- 公開 Webhook：部署至有 HTTPS 的環境；本機展示時可使用 tunnel

黑客松期間不需要 Kubernetes、訊息佇列或多服務部署。

## 6. 建議專案結構

```text
elder-fall-mvp/
├── src/
│   ├── app.ts
│   ├── config.ts
│   ├── mqtt/
│   │   └── mqtt-subscriber.ts
│   ├── ai/
│   │   └── fall-detector.ts
│   ├── events/
│   │   ├── event-model.ts
│   │   ├── event-repository.ts
│   │   └── event-service.ts
│   ├── line/
│   │   ├── line-service.ts
│   │   └── line-webhook.ts
│   └── web/
│       └── routes.ts
├── public/
│   └── index.html
├── data/
│   └── images/
├── .env.example
├── package.json
├── tsconfig.json
└── README.md
```

## 7. 最小資料模型

### FallEvent

```ts
interface FallEvent {
  id: string;
  deviceId: string;
  imagePath: string;
  isFall: boolean;
  confidence?: number;
  reason?: string;
  status: FallEventStatus;
  detectedAt: string;
  elderRespondedAt?: string;
  familyNotifiedAt?: string;
}
```

### MVP 固定使用者設定

第一版不建立完整會員系統，先從環境變數讀取：

```env
ELDER_LINE_USER_ID=...
FAMILY_LINE_USER_ID=...
```

未來可替換成資料庫中的長輩、家屬及綁定關係。

## 8. 環境設定

```env
PORT=3000

MQTT_BROKER_URL=wss://broker.example.com:8084/mqtt
MQTT_USERNAME=
MQTT_PASSWORD=
MQTT_TOPIC=lifepilot/device/esp32cam01/image
MQTT_DEVICE_ID=esp32cam01

OPENAI_API_KEY=
OPENAI_MODEL=

LINE_CHANNEL_ACCESS_TOKEN=
LINE_CHANNEL_SECRET=
ELDER_LINE_USER_ID=
FAMILY_LINE_USER_ID=

DATABASE_PATH=./data/mvp.sqlite
IMAGE_DIRECTORY=./data/images
```

所有金鑰只放在後端環境變數，不放進前端，也不提交至 Git。

## 9. 對內接口草案

```ts
interface MqttImageMessage {
  deviceId: string;
  topic: string;
  image: Buffer;
  mimeType: "image/jpeg" | "image/png";
  receivedAt: Date;
}

interface FallDetectionResult {
  isFall: boolean;
  confidence?: number;
  reason: string;
}

interface FallDetector {
  detect(image: Buffer, mimeType: string): Promise<FallDetectionResult>;
}

interface NotificationService {
  askElderForHelp(event: FallEvent): Promise<void>;
  notifyFamily(event: FallEvent): Promise<void>;
}
```

先使用 OpenAI 與 LINE 實作這些接口。未來更換模型或通知管道時，不必重寫事件流程。

## 10. MVP 暫不實作

以下項目先保留接口或 TODO：

- 多張連續影格的跌倒分析。
- 專用人體姿態辨識模型。
- 多租戶與完整權限管理。
- 多位長輩、多台攝影機動態設定。
- 一位長輩綁定多位家屬。
- 長輩未回覆時的自動升級通知。
- 家屬未回覆時通知下一位家屬。
- SMS、電話及緊急服務通知。
- MQTT 自訂圖片分片協議。
- 完整重試、死信佇列與災難復原。
- 雲端物件儲存與圖片生命週期管理。
- 人工審核後台。
- 正式的個資同意與資料保存政策流程。

預留方法：

```ts
verifyWithMultipleFrames(images): Promise<FallDetectionResult>
scheduleNoResponseEscalation(eventId): Promise<void>
notifyFamilyMembers(event, familyMembers): Promise<void>
notifyBySms(event): Promise<void>
notifyByPhone(event): Promise<void>
requestManualReview(event): Promise<void>
```

## 11. 基本例外處理範圍

MVP 只做必要處理：

- MQTT 斷線：記錄狀態，交由 Client 內建機制嘗試重連。
- 非圖片 payload：忽略並寫 log。
- OpenAI 呼叫失敗：事件標記為 `FAILED`，不發 LINE。
- LINE 發送失敗：寫 log 並將事件標記為 `FAILED`。
- LINE Webhook 簽章錯誤：回傳 401。
- 查無 eventId：回傳成功但記錄 warning，避免 webhook 不斷重送。

暫不建立複雜的 retry policy，但呼叫位置應包在獨立 service 中，方便後續加入。

## 12. 重要限制

- 此系統是「疑似跌倒提醒」，不能宣稱是醫療診斷。
- 單張圖片可能把躺下、坐地、撿東西或運動誤判為跌倒。
- 攝影機角度、遮蔽、光線及圖片品質會影響判斷。
- MVP 沒有處理長輩失去意識而無法操作 LINE 的情況。
- 正式上線前必須補上未回覆升級、監控、重試、安全及個資保護機制。

展示時應明確稱為「AI 疑似跌倒偵測 Demo」。

## 13. 開發順序

### Milestone 1：MQTT 圖片接收

- 建立後端專案。
- 連接 Broker 並訂閱 Topic。
- 接收及保存 JPEG／PNG。
- 在 log 或測試頁顯示最新圖片。

### Milestone 2：OpenAI 跌倒判斷

- 建立 Fall Detector 接口。
- 串接 OpenAI 圖片輸入。
- 驗證固定 JSON 結果。
- 使用正常與疑似跌倒圖片測試。

### Milestone 3：LINE 詢問長輩

- 建立 LINE Official Account 與 Messaging API。
- 取得測試長輩 LINE User ID。
- 發送有兩個按鈕的確認訊息。

### Milestone 4：Webhook 與家屬通知

- 建立公開 HTTPS Webhook。
- 接收長輩 postback。
- 點擊「需要協助」後通知家屬。
- 點擊「我沒事」後關閉事件。

### Milestone 5：整合展示

- 從 MQTT 發送正常圖片，確認不發 LINE。
- 從 MQTT 發送跌倒圖片，確認長輩收到 LINE。
- 長輩點擊按鈕，確認家屬收到通知。
- 管理頁顯示整個事件狀態。

## 14. MVP 驗收條件

- [ ] 後端可以成功連接 MQTT Broker。
- [ ] 後端可以訂閱指定 Topic。
- [ ] MQTT 發布 JPEG 或 PNG 後，後端可以正確取得圖片。
- [ ] 後端可以把圖片送到 OpenAI API。
- [ ] AI 結果可以解析成固定的 `FallDetectionResult`。
- [ ] `isFall=false` 時不發送 LINE 告警。
- [ ] `isFall=true` 時建立唯一事件。
- [ ] 長輩可以收到包含兩個按鈕的 LINE 訊息。
- [ ] 長輩點「我沒事」後事件狀態更新為 `ELDER_SAFE`。
- [ ] 長輩點「需要協助」後家屬收到 LINE 訊息。
- [ ] 圖片、AI 結果及事件狀態可被查閱。
- [ ] API Key 與 LINE Token 不存在前端程式或 Git 紀錄中。

## 15. Demo 劇本

### 情境 A：未跌倒

1. 測試程式發布一張正常活動圖片到 MQTT。
2. 後端收到圖片並顯示。
3. AI 回傳 `isFall=false`。
4. 系統記錄結果，不發 LINE。

### 情境 B：跌倒但不需協助

1. 發布一張疑似跌倒圖片。
2. AI 回傳 `isFall=true`。
3. 長輩收到 LINE 確認訊息。
4. 長輩點「我沒事」。
5. 事件狀態變成 `ELDER_SAFE`。

### 情境 C：跌倒且需要協助

1. 發布一張疑似跌倒圖片。
2. AI 回傳 `isFall=true`。
3. 長輩收到 LINE 確認訊息。
4. 長輩點「需要協助」。
5. 家屬收到 LINE 告警。
6. 事件狀態變成 `FAMILY_NOTIFIED`。

## 16. 完成定義

黑客松 MVP 完成的判斷標準，不是每個正式例外都已處理，而是以下端到端流程可以穩定展示至少一次：

```text
MQTT 圖片
→ OpenAI 疑似跌倒判斷
→ LINE 詢問長輩
→ 長輩按下需要協助
→ LINE 通知家屬
```

同時，MQTT、AI、事件管理及 LINE 通知均透過獨立模組或接口隔離，使黑客松後能逐步補上連續影格判斷、未回覆升級、多使用者及正式部署能力。
