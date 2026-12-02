import { loginWithPassword } from "@/app/login/actions";
import { isAccessConfigured, isAccessGateEnabled } from "@/lib/access-auth";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; next?: string }>;
}) {
  const params = await searchParams;
  const gateOn = isAccessGateEnabled();
  const configured = isAccessConfigured();
  const next = params.next?.startsWith("/") && !params.next.startsWith("//") ? params.next : "/";

  let message: string | null = null;
  if (!gateOn) {
    message = "접근 비밀번호가 설정되지 않아 게이트가 꺼져 있습니다. 홈으로 이동하세요.";
  } else if (!configured || params.error === "config") {
    message = "서버에 APP_ACCESS_PASSWORD와 APP_SESSION_SECRET을 모두 설정한 뒤 다시 배포하세요.";
  } else if (params.error === "password") {
    message = "비밀번호가 올바르지 않습니다.";
  }

  return (
    <div className="login-page">
      <section className="login-card" aria-labelledby="login-title">
        <p className="login-eyebrow">DISPATCH ACCESS</p>
        <h1 id="login-title">배차 시스템 입장</h1>
        <p className="login-copy">내부용 공유 비밀번호로 들어갑니다.</p>
        {message ? <p className="login-error" role="alert">{message}</p> : null}
        {gateOn && configured ? (
          <form action={loginWithPassword} className="login-form">
            <input type="hidden" name="next" value={next} />
            <label htmlFor="access-password">비밀번호</label>
            <input
              autoComplete="current-password"
              className="dispatch-input"
              id="access-password"
              name="password"
              required
              type="password"
            />
            <button className="dispatch-primary-button" type="submit">
              입장
            </button>
          </form>
        ) : !gateOn ? (
          <p className="login-copy">
            <a href="/">배차 관리로 이동</a>
          </p>
        ) : null}
      </section>
    </div>
  );
}
