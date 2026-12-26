import { AppError, DEFAULT_LANGUAGE } from "@stockai/shared";
import { type MessageKey, translate } from "../../i18n/core";
import { getEnv } from "../env";
import { chosenLanguage } from "../text";

/**
 * Sends the sign-in code through Resend's HTTP API. Used only when EMAIL_PROVIDER=resend. No SDK: it is one request.
 * Errors carry the HTTP status only: the code is a credential and must not reach a log.
 */
export async function sendSignInEmail(to: string, code: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  const env = getEnv();
  const language = (await chosenLanguage()) ?? DEFAULT_LANGUAGE;
  const t = (key: MessageKey, values?: Record<string, string>) => translate(language, key, values);
  const text = [t("email.hello"), "", t("email.code"), "", code, "", t("email.neverShare"), t("email.ignore")].join("\n");
  let status = 0;
  try {
    const res = await fetchImpl("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({ from: env.EMAIL_FROM, to: [to], subject: t("email.subject", { code }), text }),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) return;
    status = res.status;
  } catch {
    // network error or timeout: same outcome for the person signing in
  }
  throw new AppError("SERVICE_UNAVAILABLE", status ? `Email provider answered ${status}` : "Email provider could not be reached");
}
