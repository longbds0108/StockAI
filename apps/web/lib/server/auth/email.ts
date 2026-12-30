import { AppError, DEFAULT_LANGUAGE } from "@stockai/shared";
import type { MessageKey } from "../../i18n/core";
import { translate } from "../../i18n/texts";
import { getEnv } from "../env";
import { chosenLanguage } from "../text";

type Mail = { to: string; subject: string; text: string };
const TIMEOUT_MS = 10_000;

/**
 * Sends the sign-in code through the provider in EMAIL_PROVIDER: a Gmail account, or Resend. Errors carry the status
 * of the provider only: the code is a credential and must not reach a log, and neither may the password.
 */
export async function sendSignInEmail(to: string, code: string, via: { fetch?: typeof fetch; smtp?: typeof overSmtp } = {}): Promise<void> {
  const language = (await chosenLanguage()) ?? DEFAULT_LANGUAGE;
  const t = (key: MessageKey, values?: Record<string, string>) => translate(language, key, values);
  const text = [t("email.hello"), "", t("email.code"), "", code, "", t("email.neverShare"), t("email.ignore")].join("\n");
  const mail = { to, subject: t("email.subject", { code }), text };
  const status = getEnv().EMAIL_PROVIDER === "gmail" ? await (via.smtp ?? overSmtp)(gmail(), mail) : await throughResend(mail, via.fetch ?? fetch);
  if (status === "sent") return;
  throw new AppError("SERVICE_UNAVAILABLE", status ? `Email provider answered ${status}` : "Email provider could not be reached");
}

/** What a provider said: "sent", the code of its refusal, or 0 when nothing came back. */
type Outcome = "sent" | number;

async function throughResend({ to, subject, text }: Mail, fetchImpl: typeof fetch): Promise<Outcome> {
  const env = getEnv();
  try {
    const res = await fetchImpl("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({ from: env.EMAIL_FROM, to: [to], subject, text }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return res.ok ? "sent" : res.status;
  } catch {
    return 0; // network error or timeout: same outcome for the person signing in
  }
}

/** Gmail's own server, always encrypted. The account signs in with an app password and is also the sender. */
const gmail = () => {
  const { GMAIL_USER: user, GMAIL_APP_PASSWORD: pass } = getEnv();
  return { host: "smtp.gmail.com", port: 465, secure: true, auth: { user, pass } };
};
async function overSmtp(server: ReturnType<typeof gmail>, { to, subject, text }: Mail): Promise<Outcome> {
  const { createTransport } = await import("nodemailer");
  const transport = createTransport({ ...server, connectionTimeout: TIMEOUT_MS, greetingTimeout: TIMEOUT_MS, socketTimeout: TIMEOUT_MS });
  try {
    // addresses as objects: a string could be read as a list of several recipients
    await transport.sendMail({ from: { name: "StockAI", address: server.auth.user }, to: { name: "", address: to }, subject, text });
    return "sent";
  } catch (e) {
    return (e as { responseCode?: number }).responseCode ?? 0;
  } finally {
    transport.close();
  }
}
