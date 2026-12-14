import { Community } from "./Community";
import { Profile, Actions } from "./Profile";
import { Matches } from "./Matches";
import { Friends, useFriends, type Social } from "./Friends";
import { Collection } from "./Collection";
import { type Summary } from "./api";
import { useState, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Link, NavLink, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { motion, MotionConfig, useReducedMotion, useDragControls } from "framer-motion";
import {
  LayoutDashboard,
  Gamepad2,
  Trophy,
  ChartNoAxesColumn,
  Boxes,
  History,
  Users,
  Eye,
  Settings,
  PanelLeft,
  Bell,
  ChevronDown,
  Menu,
  X,
  LogOut,
  BookOpen,
} from "lucide-react";
import { api, type Player } from "./api";
import "@fontsource/cinzel/latin-700.css";
import "@fontsource/barlow/latin-400.css";
import "@fontsource/barlow/latin-500.css";
import "@fontsource/barlow/latin-600.css";
import "@fontsource/barlow-condensed/latin-600.css";
import "./style.css";

const nav = [
  ["Dashboard", LayoutDashboard, "/dashboard"],
  ["Play", Gamepad2, "/"],
  ["Tournaments", Trophy, "/tournaments"],
  ["Leaderboard", ChartNoAxesColumn, "/leaderboard"],
  ["Collection", Boxes, "/collection"],
  ["History", History, "/history"],
  ["Friends", Users, "/friends"],
  ["Spectate", Eye, "/watch"],
  ["Settings", Settings, "/settings"],
  ["How to play", BookOpen, "/?rules=1"],
] as const;
function Links({ mobile = false, more = false }: { mobile?: boolean; more?: boolean }) {
  return nav.map(([label, Icon, path], i) => {
    if (more && [0, 1, 3, 6].includes(i)) return null;
    if (mobile && ![0, 1, 3, 6].includes(i)) return null;
    const content = (
      <>
        <Icon aria-hidden />
        <span>{mobile && i === 3 ? "Ranks" : mobile && i === 0 ? "Home" : label}</span>
      </>
    );
    return path === "/" || path.startsWith("/?") ? (
      <a key={path} title={label} aria-label={label} href={path}>
        {content}
      </a>
    ) : (
      <NavLink key={path} aria-label={label} title={label} to={path}>
        {content}
      </NavLink>
    );
  });
}
const client = new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 5000 } } });
function App() {
  const { pathname: rawPath } = useLocation();
  const pathname = rawPath.replace(/\/$/, "");
  const [mini, collapse] = useState(() => localStorage.getItem("compact") === "1");
  const reduced = useReducedMotion();
  const drag = useDragControls();
  const [panel, open] = useState("");
  const session = useQuery({ queryKey: ["me"], queryFn: () => api<{ user: Player | null }>("me") });
  const user = session.data?.user;
  const social = useFriends(user);
  const summary = useQuery({
    queryKey: ["summary", user?.name],
    queryFn: () => api<Summary>("summary"),
    enabled: !!user,
  });
  const count = social.data?.list.filter((f) => f.status === "received" || f.invite).length;
  const title =
    nav.find((n) => n[2] === pathname)?.[0] || (pathname.startsWith("/profile/") ? "Profile" : "Replay");
  useEffect(() => {
    open("");
    document.title = title + " · Baagh-Chaal";
    window.scrollTo(0, 0);
  }, [pathname]);
  useEffect(() => {
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        document.querySelector<HTMLElement>("[data-popup] button[aria-expanded=true]")?.focus();
        open("");
      }
    };
    const outside = (e: Event) => {
      if (!(e.target as Element).closest("[data-popup]")) open("");
    };
    document.addEventListener("keydown", escape);
    document.addEventListener("click", outside);
    return () => {
      document.removeEventListener("keydown", escape);
      document.removeEventListener("click", outside);
    };
  }, []);
  const toggle = (name: string) => open(panel === name ? "" : name);
  return (
    <div className={"shell " + (mini ? "mini" : "")}>
      <a className="skip" href="#content">
        Skip to content
      </a>
      <aside>
        <a href="/" className="brand" aria-label="Baagh-Chaal">
          <svg viewBox="0 0 36 36" aria-hidden>
            <path
              d="M18 2 34 18 18 34 2 18Z M10 10V26H26V10Z M2 18H34 M18 2V34 M10 10L26 26M26 10L10 26"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
            />
          </svg>
          <span>Baagh-Chaal</span>
        </a>
        <nav aria-label="Main">
          <Links />
        </nav>
      </aside>
      <header>
        <button
          className="collapseRail icon"
          aria-label="Toggle sidebar"
          aria-expanded={!mini}
          onClick={() => {
            localStorage.setItem("compact", mini ? "0" : "1");
            collapse(!mini);
          }}
        >
          <PanelLeft />
        </button>
        <h1>{title}</h1>
        <span className={user ? "presence" : "guest"}>
          {social.data?.active ? "In game" : user ? (social.isError ? "Offline" : "Online") : "Guest"}
        </span>
        <div className="relative" data-popup>
          <button
            className="icon"
            onClick={() => toggle("alerts")}
            aria-label="Notifications"
            aria-description={count ? count + " pending" : undefined}
            aria-expanded={panel === "alerts"}
          >
            <Bell />
            {!!count && <b className="notice">{count}</b>}
          </button>
          {panel === "alerts" && (
            <div className="flyout alerts">
              <Friends user={user} alerts />
            </div>
          )}
        </div>
        <div className="relative" data-popup>
          <button
            aria-label="Player menu"
            className="account"
            onClick={() => toggle("account")}
            aria-expanded={panel === "account"}
          >
            <span
              className={
                "avatar " + (summary.data?.gear.avatar || "") + " " + (summary.data?.gear.frame || "")
              }
            />
            <span>{user?.name || "Guest"}</span>
            <ChevronDown size={16} />
          </button>
          {panel === "account" && (
            <div className="flyout">
              {user && (
                <Link to={"/profile/" + user.name}>
                  <Users /> My profile
                </Link>
              )}
              <Link to="/settings">
                <Settings /> Settings
              </Link>
              {user ? (
                <button
                  onClick={async () => {
                    if (
                      social.data?.active &&
                      !confirm("Sign out during a match? Your clock or reconnect deadline will continue.")
                    )
                      return;
                    await api("auth/logout", {});
                    location.reload();
                  }}
                >
                  <LogOut />
                  Sign out
                </button>
              ) : (
                <a href="/?hub=login">Sign in or register</a>
              )}
            </div>
          )}
        </div>
      </header>
      <main id="content" tabIndex={-1}>
        {summary.isError && (
          <p role="alert">
            Unable to load your profile. <button onClick={() => summary.refetch()}>Retry</button>
          </p>
        )}
        {session.isError ? (
          <button onClick={() => session.refetch()}>Connection failed. Retry</button>
        ) : session.isPending ? (
          <p role="status">Loading player…</p>
        ) : (
          <Home user={user} summary={summary.data} active={social.data?.active} pathname={pathname} />
        )}
      </main>
      <nav className="bottom" data-popup aria-label="Mobile">
        <Links mobile />
        <button
          aria-label="More destinations"
          aria-expanded={panel === "more"}
          onClick={() => toggle("more")}
        >
          {panel === "more" ? <X /> : <Menu />}More
        </button>
        {panel === "more" && (
          <motion.div
            className="flyout"
            drag={reduced ? false : "y"}
            dragListener={false}
            dragControls={drag}
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0, bottom: 0.55 }}
            dragTransition={{ bounceStiffness: 520, bounceDamping: 36 }}
            onDragEnd={(_, info) => {
              if (info.offset.y > 90 || info.velocity.y > 550) open("");
            }}
            initial={reduced ? false : { opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18, ease: [0.23, 1, 0.32, 1] }}
          >
            {!reduced && <div className="grip" aria-hidden onPointerDown={(e) => drag.start(e)} />}
            <Links more />
          </motion.div>
        )}
      </nav>
    </div>
  );
}
function Home({
  user,
  summary,
  active,
  pathname,
}: {
  user?: Player | null;
  summary?: Summary;
  active?: Social["active"];
  pathname: string;
}) {
  if (
    ["/settings", "/leaderboard", "/watch", "/tournaments"].includes(pathname) ||
    pathname.startsWith("/profile/")
  )
    return <Community user={user} key={pathname} summary={summary} />;
  if (pathname === "/friends") return <Friends user={user} />;
  if (pathname === "/history" || pathname.startsWith("/replay/"))
    return <Matches user={user} key={pathname} />;
  if (pathname === "/collection") return <Collection user={user} summary={summary} />;
  return (
    <>
      <Profile user={user} summary={summary} />
      <Actions user={user} active={active} />
      <div className="lower">
        <Collection preview user={user} summary={summary} />
        <Friends preview user={user} />
        <Matches preview user={user} />
      </div>
    </>
  );
}
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <BrowserRouter>
      <MotionConfig reducedMotion="user">
        <App />
      </MotionConfig>
    </BrowserRouter>
  </QueryClientProvider>,
);
