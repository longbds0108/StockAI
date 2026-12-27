/** Links that open a ready message in the person's own app. Nothing is sent until they press send there. */
export function sendLinks({ text, subject, email, phone }: { text: string; subject: string; email?: string | null; phone?: string | null }) {
  const body = encodeURIComponent(text);
  const number = (phone ?? "").replace(/[^+\d]/g, "");
  // WhatsApp needs the country code. A local number could reach a stranger, so the person picks the contact instead.
  const whatsapp = number.startsWith("+") ? number.slice(1) : "";
  // Telegram's share page must be given a link; it puts that link above the message
  const url = /https?:\/\/\S+/.exec(text)?.[0];
  return {
    whatsapp: `https://wa.me/${whatsapp}?text=${body}`,
    telegram: url ? `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${body}` : null,
    email: `mailto:${encodeURIComponent(email ?? "")}?subject=${encodeURIComponent(subject)}&body=${body}`,
    sms: `sms:${number}?&body=${body}`,
  };
}
