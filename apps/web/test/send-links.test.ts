import { describe, expect, it } from "vitest";
import { sendLinks } from "@/lib/client/send-links";

const text = "Order PO-1: 5 × 3.60 USDC & more\nConfirm at: https://shop.example/s/abc_1 (expires Friday)";
const links = (phone?: string | null, message = text) => sendLinks({ text: message, subject: "PO-1 & co", email: "a@example.com", phone });

describe("links that open the order in the person's own app", () => {
  it("carry the whole message", () => {
    const l = links("+84 900-000-000");
    expect(new URL(l.whatsapp).searchParams.get("text")).toBe(text);
    expect(new URL(l.telegram!).searchParams.get("text")).toBe(text);
    expect(new URL(l.telegram!).searchParams.get("url")).toBe("https://shop.example/s/abc_1");
    expect(new URL(l.email).searchParams.get("subject")).toBe("PO-1 & co");
    expect(new URL(l.email).searchParams.get("body")).toBe(text);
    expect(l.sms).toBe(`sms:+84900000000?&body=${encodeURIComponent(text)}`);
  });
  it("WhatsApp gets a number only when it has a country code", () => {
    expect(new URL(links("+84 900-000-000").whatsapp).pathname).toBe("/84900000000");
    for (const p of ["0900 000 000", "", null, undefined]) expect(new URL(links(p).whatsapp).pathname).toBe("/");
  });
  it("Telegram is left out when the message has no link", () => {
    expect(links(null, "no link here").telegram).toBeNull();
  });
});
