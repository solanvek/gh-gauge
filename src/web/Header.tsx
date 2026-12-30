import * as es from "es-toolkit";
import { Check, Gauge, LogIn, LogOut, Monitor, Moon, Sun } from "lucide-react";
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { type Account, oauthEnabled, signIn } from "./auth.ts";
import { Avatar, RepoSearch } from "./RepoSearch.tsx";

const themes = [
  { value: "system", label: "System", icon: Monitor },
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
];
const systemTheme = matchMedia("(prefers-color-scheme: dark)");
function watchTheme(update: () => void) {
  systemTheme.addEventListener("change", update);
  return () => systemTheme.removeEventListener("change", update);
}

interface HeaderProps {
  account: Account | null;
  onSelect: (repo: string) => void;
  onInvalidToken: () => void;
  onSignOut: () => void;
  onError: (message: string) => void;
}

export function Header({ account, onSelect, onInvalidToken, onSignOut, onError }: HeaderProps) {
  const [preference, setPreference] = useState(
    () =>
      themes.find(({ value }) => value === document.documentElement.dataset.initialPreference) ??
      themes[0],
  );
  const system = useSyncExternalStore(watchTheme, () => (systemTheme.matches ? "dark" : "light"));
  const theme = preference.value === "system" ? system : preference.value;
  const logo = useRef<SVGSVGElement>(null);

  function chooseTheme(option: (typeof themes)[number]) {
    setPreference(option);
    es.attempt(() => {
      if (option.value === "system") localStorage.removeItem("theme");
      else localStorage.setItem("theme", option.value);
    });
  }

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
    const icon = logo.current;
    const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (icon && link) {
      const svg = icon.outerHTML.replace("currentColor", getComputedStyle(icon).color);
      link.href = `data:image/svg+xml,${encodeURIComponent(svg)}`;
    }
  }, [theme]);

  async function handleSignIn() {
    try {
      await signIn();
    } catch {
      onError("Allow browser storage to sign in with GitHub.");
    }
  }

  return (
    <header className="border-b border-line bg-panel">
      <div className="page-width flex flex-wrap items-center gap-3 py-3 sm:flex-nowrap sm:gap-4 sm:py-4 md:gap-6 lg:gap-12">
        <a
          className="flex items-center gap-2 text-lg font-bold tracking-tighter whitespace-nowrap sm:text-xl"
          href="./"
        >
          <Gauge ref={logo} size={32} aria-hidden="true" />
          gh-gauge
        </a>
        <RepoSearch token={account?.token} onInvalidToken={onInvalidToken} onSelect={onSelect} />
        <nav className="ml-auto flex items-center gap-1 md:gap-2">
          <a
            className="grid size-8 place-items-center rounded-lg transition-colors hover:bg-hover"
            href="https://github.com/solanvek/gh-gauge"
            target="_blank"
            title="View on GitHub"
            aria-label="View gh-gauge on GitHub"
          >
            <span className="size-4 bg-current mask-[url(./github.svg)]" />
          </a>
          <button
            className="size-8 [anchor-name:--theme]"
            title={`Theme (${preference.label})`}
            aria-label="Theme"
            popoverTarget="theme-menu"
          >
            <preference.icon size={16} />
          </button>
          <div
            id="theme-menu"
            className="action-menu [position-anchor:--theme]"
            popover="auto"
            role="group"
            aria-label="Theme"
          >
            {themes.map((option) => (
              <button
                key={option.value}
                className="aria-pressed:text-accent"
                aria-pressed={preference === option}
                popoverTarget="theme-menu"
                popoverTargetAction="hide"
                onClick={() => chooseTheme(option)}
              >
                <option.icon size={16} />
                {option.label}
                {preference === option && <Check className="ml-auto" size={16} />}
              </button>
            ))}
          </div>
          {account ? (
            <>
              <button
                className="size-8 rounded-full [anchor-name:--account]"
                popoverTarget="account-menu"
                title={account.login}
                aria-label="GitHub account"
              >
                <Avatar
                  owner={account.login}
                  avatarUrl={account.avatarUrl}
                  className="size-8 rounded-full border border-line"
                />
              </button>
              <div
                id="account-menu"
                className="action-menu [position-anchor:--account]"
                popover="auto"
              >
                <button onClick={onSignOut}>
                  <LogOut size={16} />
                  Sign out
                </button>
              </div>
            </>
          ) : (
            oauthEnabled &&
            "toBase64" in Uint8Array.prototype && (
              <button
                className="h-8 border-line max-md:w-8 sm:border sm:bg-control sm:shadow-panel sm:hover:bg-hover md:px-3"
                onClick={handleSignIn}
                title="Sign in with GitHub"
                aria-label="Sign in with GitHub"
              >
                <LogIn size={16} />
                <span className="max-md:hidden">Sign in</span>
              </button>
            )
          )}
        </nav>
      </div>
    </header>
  );
}
