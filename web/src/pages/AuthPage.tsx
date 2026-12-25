import { useI18n } from "../i18n";
import { GOOGLE_SIGN_IN_URL } from "../auth";
import { LogoMark } from "../components/Logo";
import { Sprout } from "../components/Sprout";
import { hasSettingsDraft } from "../settingsDraft";

/** Why Google sent the visitor back without signing them in (`#/signin?error=…`, set by routes/auth.ts). */
const ERRORS = new Map([
  ["cancelled", "Sign-in was cancelled."],
  ["conflict", "This email is already linked to a different Google account."],
  ["unavailable", "Sign-in isn't set up on this site yet."],
]);
/** What the callback put in the address. */
export function signInResult(): { error: string | null; next?: "settings" } {
  const hash = window.location.hash;
  if (!hash.startsWith("#/signin")) return { error: null };
  const query = new URLSearchParams(hash.split("?")[1]);
  const code = query.get("error");
  return {
    error: code === null ? null : ERRORS.get(code) ?? "Google sign-in didn't work. Try again.",
    next: query.get("next") === "settings" ? "settings" : undefined,
  };
}

export function AuthPage({ next, error, signedInAs }: { next?: "settings"; error: string | null; signedInAs?: string }) {
  const { text: localize } = useI18n();
  return (
    <div className="auth">
      <aside className="auth-brand">
        <div className="auth-pitch">
          <p className="auth-eyebrow">NASA Space Apps NYC 2026</p>
          <p className="auth-name">Soil Sense</p>
          <p className="auth-tagline">{localize("Teaching satellites to speak Farmer.")}</p>
        </div>
        <Sprout mood="hello" width={230} className="auth-sprout" />
        <p className="auth-brand-foot">{localize("Meet Sprout. Rises where the soil needs a rest. Speaks your language, by phone.")}</p>
      </aside>

      <main className="auth-main">
        <div className="auth-card">
          <div className="auth-logo auth-logo-mobile">
            <LogoMark size={32} />
            <span>Soil Sense</span>
          </div>

          <header className="auth-head">
            <h1>{localize("Sign in")}</h1>
            <p>{localize("You don't need an account to plan a field or chat with Sprout.")}</p>
          </header>

          {error && (
            <p className="auth-error" role="alert">
              {localize(error)}
            </p>
          )}

          {next === "settings" && hasSettingsDraft() && <p className="auth-fine" role="status">{localize("Sign in again to get back to your unsaved Settings changes.")}</p>}
          {signedInAs && <p className="auth-fine">{localize("Still signed in:")} {signedInAs}</p>}

          {/* A plain link: the Worker redirects to Google and back, so no Google script runs on our pages. */}
          <a className="auth-google" href={next ? `${GOOGLE_SIGN_IN_URL}?next=${next}` : GOOGLE_SIGN_IN_URL}>
            <img src="/images/google-g.png" alt="" width={20} height={20} />
            <span>{localize("Continue with Google")}</span>
          </a>
        </div>
        <p className="auth-fine">{localize("We store your email address and Google account ID. We can't see your Gmail, contacts or files.")}</p>
        <p className="auth-fine">{localize("Built on NASA and USDA data.")}</p>
      </main>
    </div>
  );
}

/** Settings edits the live phone agent, so an ordinary account cannot open it. */
export function TeamOnlyPage() {
  const { text: localize } = useI18n();
  return (
    <main className="auth-main">
      <div className="auth-card">
        <header className="auth-head">
          <h1>{localize("Settings")}</h1>
          <p>{localize("Only the Soil Sense team can use Settings.")}</p>
        </header>
      </div>
    </main>
  );
}
