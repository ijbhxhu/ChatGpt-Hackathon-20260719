import assert from "node:assert/strict";
import { test } from "node:test";
import { detectMime } from "../src/mqtt/mqtt-subscriber.js";

test("辨識 JPEG binary magic bytes", () => {
  assert.equal(detectMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), "image/jpeg");
});

test("辨識 PNG binary magic bytes", () => {
  assert.equal(detectMime(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])), "image/png");
});

test("拒絕 Base64 文字與非圖片 payload", () => {
  assert.equal(detectMime(Buffer.from("/9j/4AAQSkZJRg==")), undefined);
  assert.equal(detectMime(Buffer.from("hello")), undefined);
});
