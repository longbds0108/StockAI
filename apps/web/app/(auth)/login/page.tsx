import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getActor } from "@/lib/server/auth/actor";
import { signIn } from "@/lib/server/auth/auth";
import { DEV_LOGIN_COOKIE } from "@/lib/server/auth/dev-mailbox";
import { devEmailTransport, googleEnabled } from "@/lib/server/env";

export const metadata = { title: "Đăng nhập · StockAI" };

const ERRORS: Record<string, string> = {
  Verification: "Liên kết đăng nhập đã hết hạn hoặc đã được dùng. Hãy gửi lại liên kết mới.",
  EmailSignin: "Không gửi được liên kết đăng nhập. Vui lòng thử lại sau ít phút.",
  AccessDenied: "Tài khoản này không được phép đăng nhập.",
};

async function emailSignIn(formData: FormData) {
  "use server";
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  if (devEmailTransport()) {
    (await cookies()).set(DEV_LOGIN_COOKIE, email, { httpOnly: true, sameSite: "lax", path: "/login", maxAge: 600 });
  }
  const target = await signIn("email", { email, redirectTo: "/app", redirect: false });
  // Auth.js points at its own /api/auth/verify-request handler; go straight to our page instead,
  // so the client router never lands on an API route.
  const url = new URL(String(target), "http://local.invalid");
  if (url.pathname.endsWith("/verify-request")) redirect("/login/verify");
  redirect(url.pathname.startsWith("/login") ? `${url.pathname}${url.search}` : "/login?error=EmailSignin");
}

async function googleSignIn() {
  "use server";
  await signIn("google", { redirectTo: "/app" });
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if (await getActor()) redirect("/app");
  const { error } = await searchParams;
  const message = error ? (ERRORS[error] ?? "Đăng nhập không thành công. Vui lòng thử lại.") : null;

  return (
    <div className="app-card p-7 shadow-[0_30px_60px_-30px_rgb(16_24_40/0.25)] sm:p-8">
      <h1 className="heading text-[1.75rem]">Đăng nhập</h1>
      <p className="mt-2 text-[15px] text-muted">Nhận liên kết đăng nhập qua email. Không cần mật khẩu.</p>

      {message && (
        <p role="alert" className="alert-error mt-5">
          {message}
        </p>
      )}

      <form action={emailSignIn} className="mt-6 space-y-4">
        <div>
          <label htmlFor="email" className="label">
            Email
          </label>
          <input id="email" name="email" type="email" required autoComplete="email" className="input" placeholder="ban@cuahang.vn" />
        </div>
        <button type="submit" className="btn btn-primary w-full">
          Gửi liên kết đăng nhập
        </button>
      </form>

      {googleEnabled() && (
        <>
          <div className="my-5 flex items-center gap-3 text-[13px] text-subtle">
            <span className="h-px flex-1 bg-line" />
            hoặc
            <span className="h-px flex-1 bg-line" />
          </div>
          <form action={googleSignIn}>
            <button type="submit" className="btn btn-ghost w-full">
              Tiếp tục với Google
            </button>
          </form>
        </>
      )}
    </div>
  );
}
