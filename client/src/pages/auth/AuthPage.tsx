import { LoginForm } from "../../components/auth/Login";

// Files in client/public are served from the site root.
const AUTH_VIDEO = "/background/login.mp4";

export default function AuthPage() {
  return (
    <div className="grid min-h-svh bg-background lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      {/* Left: sign in */}
      <div className="relative flex min-h-svh items-center justify-center px-6 py-28">
        <header className="absolute inset-x-0 top-0 flex items-center justify-center gap-2.5 px-6 py-6 md:px-10 md:py-8">
          <img src="/logo.png" alt="" aria-hidden="true" className="size-8 object-contain" />
          <span className="text-base font-semibold tracking-tight">Espasyo</span>
        </header>

        <main className="w-full max-w-md">
          <LoginForm />
        </main>

        <footer className="absolute inset-x-0 bottom-0 px-6 pb-6 text-center text-xs leading-relaxed text-muted-foreground md:px-10 md:pb-8">
          <p className="mt-1">© 2026 JOCER Construction Services</p>
        </footer>
      </div>

      {/* Right: looping video (desktop only, stays fixed while the page scrolls) */}
      <div className="hidden h-svh p-3 lg:sticky lg:top-0 lg:block">
        <div className="relative h-full overflow-hidden rounded-3xl bg-muted">
          <video
            src={AUTH_VIDEO}
            autoPlay
            loop
            muted
            playsInline
            aria-hidden="true"
            className="absolute inset-0 h-full w-full object-cover"
          />
        </div>
      </div>
    </div>
  );
}