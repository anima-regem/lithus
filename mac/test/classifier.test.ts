import assert from "node:assert/strict";
import { test } from "node:test";
import { classifyNotification, type IncomingNotification } from "../src/classifier.js";

const sample = (overrides: Partial<IncomingNotification> = {}): IncomingNotification => ({
  appName: "Example", packageName: "com.example", title: "", text: "", ...overrides,
});

test("extracts four, six and eight digit OTPs, including leading zeros and title context", () => {
  for (const [title, text, otpCode] of [
    ["Bank SMS", "Your verification code is 064321. Do not share it.", "064321"],
    ["One-time PIN", "Use 8214 to verify your account.", "8214"],
    ["Security code", "04138570", "04138570"],
    ["482716", "This is your sign-in code.", "482716"],
    ["Bank SMS", "Your code is 2048. Do not share it.", "2048"],
  ]) {
    assert.deepEqual(classifyNotification(sample({ title, text })), { category: "otp", otpCode });
  }
  assert.deepEqual(classifyNotification(sample({
    appName: "WhatsApp", packageName: "com.whatsapp", text: "Your WhatsApp code: 438215",
  })), { category: "otp", otpCode: "438215" });
});

test("ignores unrelated numbers, money, years and phone numbers", () => {
  for (const text of [
    "", "Invoice #713642", "OTP verification charge: $4500", "Verification in 2026", "Code expires in 2026",
    "Verify by calling +1 (415) 555-0132", "Code support phone number: 33558877",
    "Login from 415-555-0132", "Verification charge: 4500 USD", "Code AB1234CD",
  ]) {
    assert.deepEqual(classifyNotification(sample({ text })), { category: "other" }, text);
  }
  assert.deepEqual(classifyNotification(sample({
    text: "In 2026 you paid ₹4500. Your bank OTP is 482716. Call +91 12345 67890 for help.",
  })), { category: "otp", otpCode: "482716" });
});

test("accepts year-shaped verification codes unless they appear in date or copyright context", () => {
  assert.deepEqual(classifyNotification(sample({ text: "Use 2026 to verify your account" })),
    { category: "otp", otpCode: "2026" });
  for (const text of ["Code © 2026", "Code copyright 2026", "Code January 1, 2026",
    "Code dated 01/01/2026", "Code dated 2026-01-01"]) {
    assert.deepEqual(classifyNotification(sample({ text })), { category: "other" }, text);
  }
});

test("skips dotted dates and copyright year ranges in OTP messages", () => {
  for (const text of ["Verification code (31.12.2026): 482716",
    "© 2020-2026 Acme. Your verification code is 482716"]) {
    assert.deepEqual(classifyNotification(sample({ text })), { category: "otp", otpCode: "482716" }, text);
  }
  for (const text of ["Verification code (31.12.2026)", "Verification notice. Copyright 2020 – 2026 Acme."]) {
    assert.deepEqual(classifyNotification(sample({ text })), { category: "other" }, text);
  }
});

test("ignores masked phone numbers and phone suffixes in OTP messages", () => {
  for (const text of ["We sent a verification code to your phone ending in 1234",
    "Code sent to the number that ends in 1234", "Code sent to **** 1234", "Code sent to xxx-1234",
    "Code sent to ***1234",
    "Verification sent to +12345678"]) {
    assert.equal(classifyNotification(sample({ text })).otpCode, undefined, text);
  }
  assert.deepEqual(classifyNotification(sample({ text: "Your code is 526371 for your phone ending in 1234" })),
    { category: "otp", otpCode: "526371" });
});

test("extracts a verification code wrapped in Markdown bold", () => {
  assert.deepEqual(classifyNotification(sample({ text: "Your verification code is **482716**" })),
    { category: "otp", otpCode: "482716" });
});

test("detects missed calls by known dialer package or notification text", () => {
  for (const packageName of [
    "com.google.android.dialer", "com.android.server.telecom", "com.samsung.android.dialer",
    "com.android.incallui", "com.oneplus.dialer",
  ]) {
    assert.deepEqual(classifyNotification(sample({ packageName })), { category: "missed_call" });
  }
  assert.deepEqual(classifyNotification(sample({
    appName: "WhatsApp", title: "1 MISSED CALL from Anna",
  })), { category: "missed_call" });
});

test("matches missed calls as complete words", () => {
  assert.deepEqual(classifyNotification(sample({ title: "2 missed calls" })), { category: "missed_call" });
  assert.deepEqual(classifyNotification(sample({ appName: "WhatsApp", text: "I missed calling you yesterday" })),
    { category: "message" });
});

test("recognizes common message apps by package or app name", () => {
  assert.deepEqual(classifyNotification(sample({
    packageName: "org.thoughtcrime.securesms", text: "Hello!",
  })), { category: "message" });
  assert.deepEqual(classifyNotification(sample({
    appName: "Slack", text: "A new message",
  })), { category: "message" });
});

test("a declinable call is an incoming call, not a missed one", () => {
  assert.deepEqual(classifyNotification({
    appName: "Phone", packageName: "com.google.android.dialer", title: "Bob", text: "Incoming call", callId: "c1",
  }), { category: "incoming_call" });
});
