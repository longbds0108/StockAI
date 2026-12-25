import { AppError } from "@stockai/shared";
import { getEnv } from "../env";

/**
 * Sends the sign-in link through Resend's HTTP API. Used only when EMAIL_PROVIDER=resend. No SDK: it is one request.
 * Errors carry the HTTP status only: the link is a credential and must not reach a log.
 */
export async function sendSignInEmail(to: string, url: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  const env = getEnv();
  const text = [
    "Xin chào,",
    "",
    "Mở liên kết sau để đăng nhập StockAI. Liên kết có hiệu lực trong 10 phút và chỉ dùng được một lần:",
    url,
    "",
    "Nếu bạn không yêu cầu đăng nhập, hãy bỏ qua email này.",
  ].join("\n");
  let status = 0;
  try {
    const res = await fetchImpl("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({ from: env.EMAIL_FROM, to: [to], subject: "Liên kết đăng nhập StockAI", text }),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) return;
    status = res.status;
  } catch {
    // network error or timeout: same outcome for the person signing in
  }
  throw new AppError("SERVICE_UNAVAILABLE", status ? `Email provider answered ${status}` : "Email provider could not be reached");
}
