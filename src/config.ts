import "dotenv/config";

const optional = (name: string) => process.env[name]?.trim() || undefined;

export const config = {
  port: Number(process.env.PORT || 3000),
  mqtt: {
    brokerUrl: optional("MQTT_BROKER_URL"),
    username: optional("MQTT_USERNAME"),
    password: optional("MQTT_PASSWORD"),
    topic: process.env.MQTT_TOPIC || "lifepilot/device/esp32cam01/image",
    deviceId: process.env.MQTT_DEVICE_ID || "esp32cam01"
  },
  openai: {
    apiKey: optional("OPENAI_API_KEY"),
    model: process.env.OPENAI_MODEL || "gpt-4.1-mini"
  },
  line: {
    accessToken: optional("LINE_CHANNEL_ACCESS_TOKEN"),
    channelSecret: optional("LINE_CHANNEL_SECRET"),
    elderUserId: optional("ELDER_LINE_USER_ID"),
    familyUserId: optional("FAMILY_LINE_USER_ID")
  },
  databasePath: process.env.DATABASE_PATH || "./data/mvp.sqlite",
  imageDirectory: process.env.IMAGE_DIRECTORY || "./data/images"
};
