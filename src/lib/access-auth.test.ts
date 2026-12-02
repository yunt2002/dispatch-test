import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createAccessToken,
  isAccessConfigured,
  isAccessGateEnabled,
  passwordsEqual,
  verifyAccessToken,
} from "./access-auth";

test("게이트는 APP_ACCESS_PASSWORD가 있을 때만 켜진다", () => {
  assert.equal(isAccessGateEnabled({}), false);
  assert.equal(isAccessGateEnabled({ APP_ACCESS_PASSWORD: "   " }), false);
  assert.equal(isAccessGateEnabled({ APP_ACCESS_PASSWORD: "secret" }), true);
});

test("설정 완료는 password와 session secret이 모두 필요하다", () => {
  assert.equal(isAccessConfigured({ APP_ACCESS_PASSWORD: "pw" }), false);
  assert.equal(isAccessConfigured({ APP_SESSION_SECRET: "sec" }), false);
  assert.equal(
    isAccessConfigured({ APP_ACCESS_PASSWORD: "pw", APP_SESSION_SECRET: "sec" }),
    true,
  );
});

test("올바른 비밀번호로 만든 토큰만 검증된다", async () => {
  const password = "shared-pass";
  const secret = "session-secret-value";
  const token = await createAccessToken(password, secret);
  assert.equal(await verifyAccessToken(token, password, secret), true);
  assert.equal(await verifyAccessToken(token, "wrong", secret), false);
  assert.equal(await verifyAccessToken("not-a-token", password, secret), false);
  assert.equal(await verifyAccessToken(null, password, secret), false);
  assert.equal(await verifyAccessToken("", password, secret), false);
});

test("passwordsEqual은 timing-safe하게 비교한다", () => {
  assert.equal(passwordsEqual("abc", "abc"), true);
  assert.equal(passwordsEqual("abc", "abd"), false);
  assert.equal(passwordsEqual("abc", "abcd"), false);
});
