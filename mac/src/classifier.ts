export interface IncomingNotification {
  appName: string;
  packageName: string;
  title: string;
  text: string;
  timestamp?: number;
  replyId?: string;
  callId?: string;
}

export type Category = "otp" | "incoming_call" | "missed_call" | "message" | "other";
export type Classification = { category: "otp"; otpCode: string } |
  { category: Exclude<Category, "otp">; otpCode?: never };

const otpContext = /\b(?:otp|code|verification|verify|passcode|pin|2fa|one[- ]time|log[- ]?in|sign[- ]?in|security code|auth)\b/i;
const dateBefore = /(?:(?:©|\bcopyright)\s*(?:\d{4}\s*[-–]\s*)?|\bin\s+|\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(?:\d{1,2},?\s+)?|\b\d{1,2}(?:[/-]|\.\d{1,2}\.))$/i;
const dateAfter = /^[/-]\d{1,2}\b/;
const phoneBefore = /(?:\b(?:call|phone(?: number)?|mobile(?: number)?|tel|end(?:ing|s)\s+in)\s*[:=]?|\*{3,}|\bx{2,}[- ]?|\+)\s*$/i;
const dialers = new Set([
  "com.google.android.dialer", "com.android.server.telecom", "com.samsung.android.dialer",
  "com.android.incallui", "com.oneplus.dialer",
]);
const messengers = new Set([
  "com.whatsapp", "com.whatsapp.w4b", "com.google.android.apps.messaging", "com.android.messaging",
  "com.samsung.android.messaging", "org.thoughtcrime.securesms", "org.telegram.messenger",
  "com.slack", "com.facebook.orca", "com.discord", "com.microsoft.teams",
]);
const messengerNames = /^(?:WhatsApp(?: Business)?|(?:Google |Samsung )?Messages|Signal|Telegram|Slack|Messenger|Discord|(?:Microsoft )?Teams)$/i;

function extractOtp(title: string, text: string): string | undefined {
  const fields = [title, text];
  if (!fields.some((field) => otpContext.test(field))) return;
  const candidates: { code: string; distance: number }[] = [];
  for (const field of fields) {
    const excluded = [...field.matchAll(
      /(?:[$€£₹¥]\s*\d[\d,.]*|\b(?:USD|EUR|GBP|INR|CAD|AUD)\s+\d[\d,.]*|\d[\d,.]*\s*(?:[$€£₹¥]|\b(?:USD|EUR|GBP|INR|CAD|AUD)\b)|(?:\+\d[\d ().-]{5,}\d|\b\d{2,4}[-. ]\d{3,4}[-. ]\d{3,4}\b|\(\d{2,4}\)\s*\d{3,4}[- ]\d{3,4}\b))/gi,
    )];
    const contexts = [...field.matchAll(new RegExp(otpContext.source, "gi"))];
    for (const match of field.matchAll(/(?<![\p{L}\p{N}])\d{4,8}(?![\p{L}\p{N}])/gu)) {
      const start = match.index;
      const end = start + match[0].length;
      const before = field.slice(0, start);
      const looksLikeYear = /^(?:19|20)\d{2}$/.test(match[0]) &&
        (dateBefore.test(before) || dateAfter.test(field.slice(end)));
      if (looksLikeYear ||
          phoneBefore.test(before) ||
          excluded.some((part) => start < part.index + part[0].length && end > part.index)) continue;
      const distance = Math.min(...contexts.map((context) =>
        Math.max(context.index - end, start - context.index - context[0].length, 0)));
      candidates.push({ code: match[0], distance });
    }
  }
  return candidates.sort((a, b) => a.distance - b.distance)[0]?.code;
}

export function classifyNotification(notification: IncomingNotification): Classification {
  const { appName, packageName, title, text } = notification;
  if (notification.callId) return { category: "incoming_call" };
  const otpCode = extractOtp(title, text);
  if (otpCode) return { category: "otp", otpCode };
  const app = packageName.toLowerCase();
  if (dialers.has(app) || /\bmissed\s+calls?\b/i.test(`${title} ${text}`)) return { category: "missed_call" };
  if (messengers.has(app) || messengerNames.test(appName)) return { category: "message" };
  return { category: "other" };
}
