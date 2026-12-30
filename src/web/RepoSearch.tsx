import { CircleX, Search, Star } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { InvalidTokenError, type RepoSuggestion, searchRepos } from "../github.ts";

const stars = new Intl.NumberFormat("en-US", { notation: "compact" });

export function Avatar({
  owner,
  avatarUrl,
  className = "size-7 rounded-lg",
}: {
  owner: string;
  avatarUrl?: string;
  className?: string;
}) {
  const url = new URL(
    avatarUrl ?? `https://avatars.githubusercontent.com/${encodeURIComponent(owner)}`,
  );
  url.searchParams.set("s", "96");
  const [failed, setFailed] = useState("");
  return failed === url.href ? (
    <span
      aria-hidden="true"
      className={`grid shrink-0 place-items-center bg-soft font-bold text-accent ${className}`}
    >
      {owner[0].toUpperCase()}
    </span>
  ) : (
    <img
      className={`shrink-0 ${className}`}
      src={url.href}
      alt=""
      onError={() => setFailed(url.href)}
    />
  );
}

export function RepoSearch({
  token,
  onInvalidToken,
  onSelect,
}: {
  token?: string;
  onInvalidToken: () => void;
  onSelect: (repo: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState("");
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<RepoSuggestion[]>([]);
  const [message, setMessage] = useState("");
  const [active, setActive] = useState(-1);
  const term = open ? value.trim() : "";
  const isUrl = value.includes(":");
  const expanded = open && items.length > 0;

  useEffect(() => {
    function hotkey(e: KeyboardEvent) {
      if (e.key === "/" && !(e.target instanceof HTMLInputElement)) {
        e.preventDefault();
        input.current?.focus();
      }
    }
    document.addEventListener("keydown", hotkey);
    return () => document.removeEventListener("keydown", hotkey);
  }, []);

  useEffect(() => {
    setItems([]);
    setActive(-1);
    setMessage("");
    if (term.length < 2 || isUrl) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setMessage("Searching repositories…");
      try {
        const results = await searchRepos(term, { token, signal: controller.signal });
        if (controller.signal.aborted) return;
        setItems(results);
        setMessage(results.length ? "" : "No matching repositories.");
      } catch (error) {
        if (controller.signal.aborted) return;
        if (token && error instanceof InvalidTokenError) onInvalidToken();
        else setMessage("Suggestions unavailable. Enter owner/repo directly.");
      }
    }, 350);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [term, isUrl, token]);

  function select(repo: string) {
    setOpen(false);
    setValue("");
    onSelect(repo);
  }

  return (
    <form
      role="search"
      className="relative flex h-8 flex-1 items-center gap-1 rounded-md border border-line bg-page px-0.75 text-muted focus-within:border-accent focus-within:ring-3 focus-within:ring-soft max-sm:order-3 max-sm:basis-full md:max-w-85 lg:max-w-104"
      onSubmit={(e) => {
        e.preventDefault();
        if (items[active]) return select(items[active].repo);
        if (isUrl || value.includes("/") || value.trim().length < 2) return select(value);
        if (items.length) return select(items[0].repo);

        input.current?.focus();
        setOpen(true);
      }}
    >
      <Search size={16} className="mx-1" />
      <input
        ref={input}
        className="flex-1 text-ink"
        role="combobox"
        aria-label="GitHub repository"
        aria-autocomplete="list"
        aria-expanded={expanded}
        aria-controls={expanded ? "repo-options" : undefined}
        aria-activedescendant={expanded && active >= 0 ? `repo-${active}` : undefined}
        value={value}
        placeholder="Search repository or paste GitHub URL"
        autoComplete="off"
        spellCheck={false}
        required
        onChange={(e) => {
          setValue(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Escape") setOpen(false);
          if (!open && e.key === "ArrowDown") setOpen(true);
          if (!expanded || (e.key !== "ArrowDown" && e.key !== "ArrowUp")) return;
          e.preventDefault();
          let next;
          if (e.key === "ArrowDown") {
            next = (active + 1) % items.length;
          } else {
            next = active <= 0 ? items.length - 1 : active - 1;
          }
          setActive(next);
          document.getElementById(`repo-${next}`)?.scrollIntoView({ block: "nearest" });
        }}
      />
      {value ? (
        <button
          type="button"
          className="size-6 rounded-md text-muted hover:bg-transparent hover:text-ink"
          aria-label="Clear search"
          onClick={() => {
            setValue("");
            input.current?.focus();
            setOpen(false);
          }}
        >
          <CircleX size={16} />
        </button>
      ) : (
        <kbd className="mx-1 hidden size-4 place-items-center rounded-sm border border-line bg-panel font-sans text-xs leading-none sm:grid">
          /
        </kbd>
      )}
      {open && (message || expanded) && (
        <div className="absolute inset-x-0 top-full z-10 mt-2 max-h-[50dvh] overflow-auto rounded-xl border border-line bg-panel p-1 shadow-floating">
          {message ? (
            <div className="p-2" role="status">
              {message}
            </div>
          ) : (
            <ul id="repo-options" role="listbox" aria-label="Repositories">
              {items.map(({ repo, avatarUrl, stars: count }, i) => (
                <li
                  id={`repo-${i}`}
                  key={repo}
                  role="option"
                  aria-selected={active === i}
                  className="flex cursor-pointer items-center gap-2 rounded-lg p-2 hover:bg-hover aria-selected:bg-soft"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => select(repo)}
                >
                  <Avatar owner={repo.split("/")[0]} avatarUrl={avatarUrl} />
                  <span className="truncate font-medium text-ink">{repo}</span>
                  <span className="ml-auto flex items-center gap-1 text-xs tabular-nums">
                    <Star size={14} />
                    {stars.format(count)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </form>
  );
}
