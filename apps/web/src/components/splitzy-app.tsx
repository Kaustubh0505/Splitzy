"use client";
import { WhatsAppSignIn } from "./whatsapp-sign-in";
import { AppearanceSelector } from "./appearance";
import { Assistant } from "./assistant";
import {
  GoogleSignIn,
  GooglePasswordConfirmation,
  AccountSettings,
  googleMessages,
  googleConfirmationStatus,
} from "./google-auth";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import {
  ArrowRight,
  ArrowUpRight,
  BedDouble,
  Check,
  ChevronRight,
  CircleHelp,
  Coffee,
  House,
  Link as LinkIcon,
  ListFilter,
  LogOut,
  Menu,
  MoreHorizontal,
  Plane,
  Plus,
  Search,
  ShieldCheck,
  Square,
  TrainFront,
  TrendingUp,
  Users,
  Utensils,
  Wallet,
  X,
} from "lucide-react";
import {
  querySchema,
  matchesReadExpense,
  type ReadQuery,
} from "@splitzy/contracts";
import type { Expense, Group, GroupDetail, User } from "@splitzy/contracts";
import { api, ApiError, dateLabel, json, money } from "@/lib/api";
import { Button } from "./ui/button";
import { Dialog } from "./ui/dialog";
import { Avatar } from "./avatar";
import { ExpenseEditor } from "./expense-editor";
import { GroupForm, InviteForm, SettlementForm } from "./forms";
type Modal = {
  kind:
    | "new-group"
    | "edit-group"
    | "invite"
    | "expense"
    | "expense-detail"
    | "settle"
    | "help"
    | "account"
    | "assistant";
  expense?: Expense;
} | null;
const categories = [
  "Food",
  "Travel",
  "Stay",
  "Groceries",
  "Entertainment",
  "Other",
];
function Brand() {
  return (
    <span className="brand">
      <span className="brand-symbol" aria-hidden="true">
        <Square />
        <Square />
      </span>
      Splitzy<span className="brand-period">.</span>
    </span>
  );
}
function CategoryIcon({
  category,
  description = "",
}: {
  category: string;
  description?: string;
}) {
  const Icon =
    category === "Stay"
      ? BedDouble
      : category === "Travel"
        ? description.toLowerCase().includes("train")
          ? TrainFront
          : Plane
        : category === "Food"
          ? description.toLowerCase().includes("coffee")
            ? Coffee
            : Utensils
          : Wallet;
  return (
    <span className={"category-icon category-" + category.toLowerCase()}>
      <Icon size={19} strokeWidth={1.65} />
    </span>
  );
}
function Auth({
  mode = "login",
  demoEnabled = false,
  googleEnabled = false,
  whatsappNumber,
  joinToken,
  returnTo = "/",
  oauthMessage = "",
  googleConfirmation = false,
  onSignedIn,
}: {
  mode?: "login" | "register";
  demoEnabled?: boolean;
  googleEnabled?: boolean;
  whatsappNumber?: string;
  joinToken?: string;
  returnTo?: string;
  oauthMessage?: string;
  googleConfirmation?: boolean;
  onSignedIn: (user: User, demo?: boolean) => Promise<void>;
}) {
  const [registering, setRegistering] = useState(mode === "register"),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [showBrandMotion, setShowBrandMotion] = useState(false);
  useEffect(() => {
    try {
      if (!sessionStorage.getItem("splitzy:auth-intro")) {
        sessionStorage.setItem("splitzy:auth-intro", "1");
        setShowBrandMotion(true);
      }
    } catch {
      // The auth form also works when browser storage is unavailable.
    }
  }, []);
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<{ name: string; email: string; password: string }>();
  async function submit(data: {
    name: string;
    email: string;
    password: string;
  }) {
    setBusy(true);
    setError("");
    try {
      const u = await api<User>(
        "/auth/" + (registering ? "register" : "login"),
        { method: "POST", body: json(data) },
      );
      await onSignedIn(u);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function demo() {
    setBusy(true);
    setError("");
    try {
      const u = await api<User>("/auth/login", {
        method: "POST",
        body: json({
          email: "kaustubh@splitzy.demo",
          password: "SplitzyDemo123!",
        }),
      });
      await onSignedIn(u, true);
    } catch (e) {
      setError(
        "The local demo is not seeded yet. Run pnpm dev:demo, or create your own account. " +
          (e as Error).message,
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <main
      className="auth-layout"
      data-brand-intro={showBrandMotion || undefined}
    >
      <section className="auth-main">
        <Link href="/" aria-label="Splitzy home">
          <Brand />
        </Link>
        <div className="auth-form-wrap">
          <AppearanceSelector />
          <h1>
            {googleConfirmation
              ? "Confirm your account"
              : registering
                ? "Make room for good company."
                : "Welcome back."}
          </h1>
          {!googleConfirmation && (
            <p className="auth-intro">
              {registering
                ? "An account for every adventure you share."
                : "Your people. Your plans. Everything accounted for."}
            </p>
          )}
          {googleConfirmation ? (
            <GooglePasswordConfirmation />
          ) : (
            <>
              {oauthMessage && (
                <p role="alert" className="form-error oauth-message">
                  {oauthMessage}
                </p>
              )}
              {googleEnabled && (
                <GoogleSignIn returnTo={returnTo} registering={registering} />
              )}
              {whatsappNumber && <WhatsAppSignIn onSignedIn={onSignedIn} />}
              {whatsappNumber &&
                joinToken &&
                /^[a-f0-9]{64}$/.test(joinToken) && (
                  <a
                    href={`https://wa.me/${whatsappNumber}?text=${encodeURIComponent("JOIN " + joinToken)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Join this group in WhatsApp
                  </a>
                )}
              <form onSubmit={handleSubmit(submit)} className="stack-form">
                {registering && (
                  <label>
                    Your name
                    <input
                      autoComplete="name"
                      placeholder="Kaustubh"
                      {...register("name", {
                        required: registering ? "Enter your name." : false,
                        minLength: 2,
                      })}
                    />
                    {errors.name && (
                      <span className="field-error">
                        Enter at least two characters.
                      </span>
                    )}
                  </label>
                )}
                <label>
                  Email address
                  <input
                    type="email"
                    autoComplete="email"
                    placeholder="you@example.com"
                    {...register("email", {
                      required: "Enter your email address.",
                    })}
                  />
                  {errors.email && (
                    <span className="field-error">{errors.email.message}</span>
                  )}
                </label>
                <label>
                  Password
                  <input
                    type="password"
                    autoComplete={
                      registering ? "new-password" : "current-password"
                    }
                    placeholder={
                      registering ? "At least 10 characters" : "Your password"
                    }
                    {...register("password", {
                      required: "Enter your password.",
                      minLength: registering
                        ? { value: 10, message: "Use at least 10 characters." }
                        : undefined,
                      maxLength: 72,
                    })}
                  />
                  {errors.password && (
                    <span className="field-error">
                      {errors.password.message ?? "Use at most 72 characters."}
                    </span>
                  )}
                </label>
                {error && (
                  <p className="form-error" role="alert">
                    {error}
                  </p>
                )}
                <Button className="full-width" disabled={busy}>
                  {busy
                    ? "One moment…"
                    : registering
                      ? "Create account"
                      : "Sign in"}
                  <ArrowRight size={17} />
                </Button>
              </form>
              <p className="auth-switch">
                {registering
                  ? "Already part of the group?"
                  : "New around here?"}{" "}
                <button
                  onClick={() => {
                    setRegistering(!registering);
                    setError("");
                  }}
                >
                  {registering ? "Sign in" : "Create an account"}
                </button>
              </p>
              {demoEnabled && (
                <>
                  <div className="demo-separator">
                    <span>Just taking a look?</span>
                  </div>
                  <Button
                    variant="outline"
                    className="full-width"
                    onClick={demo}
                    disabled={busy}
                  >
                    Explore the demo <ArrowRight size={16} />
                  </Button>
                  <p className="demo-note">
                    Synthetic trip data. No real money involved.
                  </p>
                </>
              )}
            </>
          )}
        </div>
        <footer className="auth-footer">Shared, simply.</footer>
      </section>
      <aside className="auth-story">
        <div className="story-content">
          <span className="story-line" />
          <h2>
            For the trip.
            <br />
            For the table.
            <br />
            For each other.
          </h2>
          <p>
            Keep the memories.
            <br />
            We’ll keep the numbers straight.
          </p>
          <div className="story-receipt">
            <div>
              <Utensils size={18} />
              <strong>Dinner by the sea</strong>
              <span>₹3,600</span>
            </div>
            <p>
              Food for four. Drinks for three.
              <br />A fair share for everyone.
            </p>
            <div className="receipt-people">
              {["K", "R", "A", "P"].map((p, i) => (
                <Avatar key={p} name={p} index={i} />
              ))}
            </div>
            <span className="receipt-label">
              An example of a shared expense
            </span>
          </div>
        </div>
        <p className="story-bottom">A little less to keep track of.</p>
      </aside>
    </main>
  );
}
export function SplitzyApp({
  groupId,
  initialNav = "Overview",
  authMode,
  joinToken,
}: {
  groupId?: string;
  initialNav?: string;
  authMode?: "login" | "register";
  joinToken?: string;
}) {
  const router = useRouter();
  const currentGroup = useRef(groupId);
  currentGroup.current = groupId;
  const [whatsappNumber, setWhatsAppNumber] = useState<string>();
  const [demoEnabled, setDemoEnabled] = useState(false);
  const [googleEnabled, setGoogleEnabled] = useState(false),
    [oauthMessage, setOauthMessage] = useState("");
  const [googleConfirmation, setGoogleConfirmation] = useState(false);
  const authReturnTo = joinToken
    ? "/join?token=" + encodeURIComponent(joinToken)
    : groupId
      ? "/groups/" + groupId
      : "/";
  const [user, setUser] = useState<User | null>(null),
    [groups, setGroups] = useState<Group[]>([]),
    [detail, setDetail] = useState<GroupDetail | null>(null),
    [loading, setLoading] = useState(true),
    [groupLoading, setGroupLoading] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState<{
      message: string;
      expenseAmount?: number;
      id: number;
    } | null>(null),
    [tab, setTab] = useState("Expenses"),
    [nav, setNav] = useState(initialNav),
    [mobile, setMobile] = useState(false),
    [narrow, setNarrow] = useState(false),
    [modal, setModal] = useState<Modal>(null),
    [search, setSearch] = useState(""),
    [category, setCategory] = useState("All categories"),
    [payer, setPayer] = useState("Everyone"),
    [fromDate, setFromDate] = useState(""),
    [toDate, setToDate] = useState(""),
    [filters, setFilters] = useState(false),
    [actionBusy, setActionBusy] = useState(false);
  const noticeSequence = useRef(0);
  const notify = useCallback((message: string, expenseAmount?: number) => {
    setNotice({ message, expenseAmount, id: ++noticeSequence.current });
  }, []);
  const [evidenceFilter, setEvidenceFilter] = useState<ReadQuery | null>(null);
  useEffect(() => {
    setEvidenceFilter(null);
  }, [groupId]);
  const loadGroups = useCallback(async () => {
    const gs = await api<Group[]>("/groups");
    setGroups(gs.sort((a, b) => a.name.localeCompare(b.name)));
    return gs;
  }, []);
  const loadDetail = useCallback(async () => {
    if (!groupId) return;
    setGroupLoading(true);
    try {
      const d = await api<GroupDetail>("/groups/" + groupId);
      if (currentGroup.current === groupId) setDetail(d);
    } catch (e) {
      if (currentGroup.current === groupId) {
        setError((e as Error).message);
        setDetail(null);
      }
    } finally {
      setGroupLoading(false);
    }
  }, [groupId]);
  useEffect(() => {
    let live = true;
    api<{
      demoMode: boolean;
      googleAuthEnabled?: boolean;
      whatsappNumber?: string;
    }>("/config")
      .then((config) => {
        if (live) {
          setDemoEnabled(config.demoMode);
          setGoogleEnabled(config.googleAuthEnabled === true);
          setWhatsAppNumber(config.whatsappNumber);
        }
      })
      .catch(() => {
        if (live) setDemoEnabled(false);
      });
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    const url = new URL(window.location.href),
      status = url.searchParams.get("oauth");
    if (!status) return;
    if (status === googleConfirmationStatus) {
      setGoogleConfirmation(true);
      return;
    }
    if (status === "google_linked") {
      notify("Google connected. Your account and expenses stay together.");
      setModal({ kind: "account" });
    } else if (Object.hasOwn(googleMessages, status)) {
      setOauthMessage(googleMessages[status]);
      setError(googleMessages[status]);
    }
    url.searchParams.delete("oauth");
    window.history.replaceState(
      window.history.state,
      "",
      url.pathname + url.search + url.hash,
    );
  }, [notify]);
  useEffect(() => {
    if (
      new URL(window.location.href).searchParams.get("oauth") ===
      googleConfirmationStatus
    ) {
      setLoading(false);
      return;
    }
    let live = true;
    api<User>("/auth/me")
      .then(async (u) => {
        if (!live) return;
        setUser(u);
        await loadGroups();
        if (authMode) router.replace("/");
      })
      .catch((e) => {
        if (live && !(e instanceof ApiError && e.status === 401))
          setError((e as Error).message);
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [loadGroups, authMode, router]);
  useEffect(() => {
    if (user && groupId) {
      setError("");
      setTab("Expenses");
      void loadDetail();
    }
  }, [user, groupId, loadDetail]);
  useEffect(() => {
    if (!notice) return;
    const id = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(id);
  }, [notice]);
  useEffect(() => {
    const media = window.matchMedia("(max-width:760px)");
    const resize = () => {
      setNarrow(media.matches);
      if (!media.matches) setMobile(false);
    };
    resize();
    media.addEventListener("change", resize);
    return () => media.removeEventListener("change", resize);
  }, []);
  useEffect(() => {
    if (!mobile) return;
    const sidebar = document.querySelector<HTMLElement>(".sidebar");
    const opener = document.querySelector<HTMLElement>(
      '[aria-label="Open navigation"]',
    );
    sidebar
      ?.querySelector<HTMLElement>('[aria-label="Close navigation"]')
      ?.focus();
    const handle = (event: KeyboardEvent) => {
      if (document.querySelector(".dialog-content")) return;
      if (event.key === "Escape") {
        setMobile(false);
        return;
      }
      if (event.key !== "Tab" || !sidebar) return;
      const nodes = Array.from(
        sidebar.querySelectorAll<HTMLElement>("a[href],button:not(:disabled)"),
      ).filter((el) => el.offsetParent !== null);
      const first = nodes[0],
        last = nodes[nodes.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener("keydown", handle);
    return () => {
      document.removeEventListener("keydown", handle);
      requestAnimationFrame(() => {
        if (!document.querySelector(".dialog-content")) opener?.focus();
      });
    };
  }, [mobile]);
  const refresh = async (message?: string, expenseAmount?: number) => {
    if (message) notify(message, expenseAmount);
    await Promise.all([loadGroups(), loadDetail()]);
  };
  const close = () => setModal(null);
  const saved = async (message: string, expenseAmount?: number) => {
    close();
    await refresh(message, expenseAmount);
  };
  async function action(fn: () => Promise<unknown>, message: string) {
    setActionBusy(true);
    try {
      await fn();
      close();
      await refresh(message);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setActionBusy(false);
    }
  }
  async function signedIn(u: User, demo = false) {
    const gs = await loadGroups();
    if (joinToken) {
      setUser(u);
      return;
    }
    if (demo) {
      const trip = gs.find((g) => g.name === "Goa getaway");
      if (trip) {
        router.replace("/groups/" + trip.id);
        return;
      }
    }
    if (authMode) router.replace("/");
    else setUser(u);
  }
  const person = (id: string) =>
    id === user?.id
      ? "You"
      : (detail?.members.find((m) => m.id === id)?.name ?? "Former member");
  const openGroup = (id: string) => {
    setMobile(false);
    setModal(null);
    setSearch("");
    setCategory("All categories");
    setPayer("Everyone");
    setFromDate("");
    setToDate("");
    router.push("/groups/" + id);
  };
  if (loading)
    return (
      <main className="loading-screen">
        <Brand />
        <span className="loading-bar" />
        <p>Getting your shared space ready…</p>
      </main>
    );
  if (!user || authMode)
    return (
      <Auth
        mode={authMode}
        demoEnabled={demoEnabled}
        googleEnabled={googleEnabled}
        whatsappNumber={whatsappNumber}
        joinToken={joinToken}
        returnTo={authReturnTo}
        oauthMessage={oauthMessage}
        googleConfirmation={googleConfirmation}
        onSignedIn={signedIn}
      />
    );
  const active = detail?.expenses.filter((e) => !e.reversed) ?? [];
  const total = active.reduce((s, e) => s + e.amount, 0),
    paid = active
      .filter((e) => e.paidBy === user.id)
      .reduce((s, e) => s + e.amount, 0),
    net = detail?.balances[user.id] ?? 0;
  const owner = detail?.group.ownerId === user.id;
  const visible =
    detail?.expenses.filter(
      (e) =>
        (!evidenceFilter || matchesReadExpense(e, evidenceFilter)) &&
        e.description.toLowerCase().includes(search.toLowerCase()) &&
        (category === "All categories" || e.category === category) &&
        (payer === "Everyone" || e.paidBy === payer) &&
        (!fromDate || e.date >= fromDate) &&
        (!toDate || e.date <= toDate),
    ) ?? [];
  const title =
    modal?.kind === "assistant"
      ? `Ask Splitzy · ${detail?.group.name ?? "Group"}`
      : modal?.kind === "new-group"
        ? "A new group, a new plan."
        : modal?.kind === "edit-group"
          ? "Group settings"
          : modal?.kind === "invite"
            ? "Bring your people along."
            : modal?.kind === "expense"
              ? modal.expense
                ? "Edit expense"
                : "Add an expense"
              : modal?.kind === "expense-detail"
                ? (modal.expense?.description ?? "Expense details")
                : modal?.kind === "settle"
                  ? "Record a payment"
                  : modal?.kind === "account"
                    ? "Account settings"
                    : "How Splitzy keeps things fair";
  return (
    <div className="app-shell">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <button
        className="sidebar-scrim"
        data-open={mobile}
        aria-hidden={!mobile}
        tabIndex={-1}
        aria-label="Close navigation"
        onClick={() => setMobile(false)}
      />
      <aside
        inert={narrow && !mobile}
        className={"sidebar" + (mobile ? " sidebar-open" : "")}
      >
        <div className="sidebar-brand">
          <Link href="/" aria-label="Splitzy home">
            <Brand />
          </Link>
          <Button
            variant="ghost"
            size="icon"
            className="mobile-only"
            aria-label="Close navigation"
            onClick={() => setMobile(false)}
          >
            <X size={20} />
          </Button>
        </div>
        <nav aria-label="Main navigation" className="main-nav">
          {[
            { name: "Overview", icon: House },
            { name: "Groups", icon: Users },
            { name: "Activity", icon: TrendingUp },
          ].map(({ name, icon: Icon }) => (
            <button
              className={
                "nav-item" +
                ((groupId ? name === "Groups" : nav === name)
                  ? " nav-active"
                  : "")
              }
              key={name}
              onClick={() => {
                setNav(name);
                setMobile(false);
                if (groupId) router.push("/?view=" + name.toLowerCase());
              }}
            >
              <Icon size={20} strokeWidth={1.7} />
              {name}
            </button>
          ))}
        </nav>
        <div className="sidebar-groups">
          <div className="sidebar-heading">
            <span>Your groups</span>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Create group"
              onClick={() => setModal({ kind: "new-group" })}
            >
              <Plus size={18} />
            </Button>
          </div>
          <nav aria-label="Your groups">
            {groups.map((g) => (
              <button
                key={g.id}
                className={
                  "group-link" + (g.id === groupId ? " group-link-active" : "")
                }
                onClick={() => openGroup(g.id)}
              >
                {g.kind === "Home" ? <House size={19} /> : <Users size={19} />}
                <span>
                  <strong>{g.name}</strong>
                  <small>
                    {g.members.length}{" "}
                    {g.members.length === 1 ? "member" : "members"}
                    {g.archived ? " · Archived" : ""}
                  </small>
                </span>
              </button>
            ))}
            {groups.length === 0 && (
              <p className="sidebar-empty">
                Your next shared plan starts here.
              </p>
            )}
          </nav>
        </div>
        <div className="sidebar-bottom">
          <button
            className="help-button"
            onClick={() => setModal({ kind: "help" })}
          >
            <CircleHelp size={17} /> A little help
          </button>
          <div className="user-row">
            <button
              className="account-menu-button"
              aria-label="Account settings"
              onClick={() => {
                setMobile(false);
                setModal({ kind: "account" });
              }}
            >
              <Avatar name={user.name} />
              <span>
                <strong>{user.name}</strong>
                <small>Account settings</small>
              </span>
            </button>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Sign out"
              onClick={async () => {
                try {
                  await api("/auth/logout", { method: "POST" });
                  setUser(null);
                  setDetail(null);
                  router.replace("/login");
                } catch (e) {
                  setError((e as Error).message);
                }
              }}
            >
              <LogOut size={17} />
            </Button>
          </div>
        </div>
      </aside>
      <div className="workspace" inert={mobile}>
        <header className="topbar">
          <div className="breadcrumb">
            <Button
              variant="ghost"
              size="icon"
              className="mobile-only"
              aria-label="Open navigation"
              onClick={() => setMobile(true)}
            >
              <Menu size={21} />
            </Button>
            <button
              onClick={() => {
                setNav("Groups");
                router.push("/");
              }}
            >
              Groups
            </button>
            <ChevronRight size={14} />
            <span>
              {joinToken
                ? "Join a group"
                : (detail?.group.name ??
                  (groupId ? "Loading…" : "Your shared space"))}
            </span>
            {detail?.group.demo && (
              <span className="demo-badge">Demo data</span>
            )}
          </div>
          <span className="topbar-note">
            <ShieldCheck size={14} /> Every expense, accounted for.
          </span>
        </header>
        <main id="main" className="main-content" tabIndex={-1}>
          {error && (
            <div role="alert" className="error-banner">
              <span>{error}</span>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setError("");
                  void refresh();
                }}
              >
                Retry
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Dismiss error"
                onClick={() => setError("")}
              >
                <X size={16} />
              </Button>
            </div>
          )}
          {joinToken ? (
            <section className="join-panel motion-view">
              <LinkIcon size={30} />
              <h1>You’re invited.</h1>
              <p>
                Join this group to share expenses and keep every balance clear.
              </p>
              <Button
                disabled={actionBusy}
                onClick={async () => {
                  setActionBusy(true);
                  try {
                    const result = await api<{ groupId: string }>(
                      "/invitations/accept",
                      { method: "POST", body: json({ token: joinToken }) },
                    );
                    await loadGroups();
                    router.replace("/groups/" + result.groupId);
                  } catch (e) {
                    setError((e as Error).message);
                  } finally {
                    setActionBusy(false);
                  }
                }}
              >
                {actionBusy ? "Joining…" : "Accept invitation"}
                <ArrowRight size={17} />
              </Button>
              <Link href="/">Back to your groups</Link>
            </section>
          ) : groupId ? (
            detail?.group.id === groupId ? (
              <div className="motion-view" key={groupId}>
                <section className="group-header">
                  <div>
                    <div className="title-with-action">
                      <h1>{detail.group.name}</h1>
                      {owner && (
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label="Group settings"
                          onClick={() => setModal({ kind: "edit-group" })}
                        >
                          <MoreHorizontal size={21} />
                        </Button>
                      )}
                    </div>
                    <p className="group-description">
                      {detail.group.description ||
                        "Good company. Shared expenses."}
                    </p>
                    <div className="member-strip">
                      {detail.members
                        .filter((m) => detail.group.members.includes(m.id))
                        .map((m, i) => (
                          <span className="member-chip" key={m.id}>
                            <Avatar name={m.name} index={i} small />
                            <span>{m.name}</span>
                          </span>
                        ))}
                    </div>
                  </div>
                  <div className="header-actions">
                    {owner && (
                      <Button
                        variant="outline"
                        disabled={detail.group.archived}
                        onClick={() => setModal({ kind: "invite" })}
                      >
                        <Users size={17} />
                        Invite members
                      </Button>
                    )}
                    <Button
                      data-dialog-return
                      disabled={detail.group.archived}
                      onClick={() => setModal({ kind: "expense" })}
                    >
                      <Plus size={19} />
                      Add expense
                    </Button>
                  </div>
                </section>
                {detail.group.archived && (
                  <div className="notice archive-notice">
                    This group is archived. Your ledger and history are
                    preserved.
                    {owner && (
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={actionBusy}
                        onClick={() =>
                          action(
                            () =>
                              api(`/groups/${groupId}`, {
                                method: "PATCH",
                                body: json({
                                  version: detail.group.version,
                                  archived: false,
                                }),
                              }),
                            "Group restored.",
                          )
                        }
                      >
                        Restore group
                      </Button>
                    )}
                  </div>
                )}
                <section className="summary-strip" aria-label="Group summary">
                  <div>
                    <span>Total spent</span>
                    <strong>{money(total)}</strong>
                  </div>
                  <div>
                    <span>You paid</span>
                    <strong>{money(paid)}</strong>
                  </div>
                  <div>
                    <span>{net >= 0 ? "You are owed" : "You owe"}</span>
                    <strong className={net >= 0 ? "positive" : "negative"}>
                      {money(Math.abs(net))}
                    </strong>
                  </div>
                </section>
                <nav className="tabs" aria-label="Group sections">
                  {["Expenses", "Balances", "Members", "Activity"].map((t) => (
                    <button
                      key={t}
                      aria-current={tab === t ? "page" : undefined}
                      className={tab === t ? "tab-active" : ""}
                      onClick={() => setTab(t)}
                    >
                      {t}
                    </button>
                  ))}
                  {groupLoading && (
                    <span className="refreshing" role="status">
                      Updating…
                    </span>
                  )}
                </nav>
                <div className="group-body">
                  <section className="ledger-panel motion-tab" key={tab}>
                    {tab === "Expenses" ? (
                      <>
                        <div className="ledger-toolbar">
                          <div className="panel-title">
                            <h2>Expenses</h2>
                            <span className="count-badge">
                              {evidenceFilter ? visible.length : active.length}
                            </span>
                          </div>
                          <div className="ledger-controls">
                            <label
                              className="search-field"
                              data-active={!!search || undefined}
                            >
                              <Search size={17} />
                              <input
                                aria-label="Search expenses"
                                placeholder="Search expenses"
                                value={search}
                                onChange={(e) => setSearch(e.target.value)}
                              />
                            </label>
                            <select
                              aria-label="Filter category"
                              data-active={
                                category !== "All categories" || undefined
                              }
                              value={category}
                              onChange={(e) => setCategory(e.target.value)}
                            >
                              <option>All categories</option>
                              {categories.map((c) => (
                                <option key={c}>{c}</option>
                              ))}
                            </select>
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label="More filters"
                              data-active={
                                payer !== "Everyone" ||
                                !!fromDate ||
                                !!toDate ||
                                undefined
                              }
                              aria-expanded={filters}
                              onClick={() => setFilters(!filters)}
                            >
                              <ListFilter size={18} />
                            </Button>
                          </div>
                        </div>
                        {evidenceFilter && (
                          <div
                            role="status"
                            className="assistant-filter-banner"
                          >
                            Showing matching expenses from Ask Splitzy.
                            <button
                              type="button"
                              className="button button-ghost"
                              onClick={() => setEvidenceFilter(null)}
                            >
                              Clear assistant filters
                            </button>
                          </div>
                        )}
                        {filters && (
                          <div className="filter-row">
                            <label>
                              Paid by
                              <select
                                value={payer}
                                onChange={(e) => setPayer(e.target.value)}
                              >
                                <option value="Everyone">Everyone</option>
                                {detail.members.map((m) => (
                                  <option key={m.id} value={m.id}>
                                    {m.name}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <label>
                              From
                              <input
                                type="date"
                                value={fromDate}
                                onChange={(e) => setFromDate(e.target.value)}
                              />
                            </label>
                            <label>
                              To
                              <input
                                type="date"
                                value={toDate}
                                onChange={(e) => setToDate(e.target.value)}
                              />
                            </label>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => {
                                setPayer("Everyone");
                                setCategory("All categories");
                                setFromDate("");
                                setToDate("");
                                setSearch("");
                              }}
                            >
                              Clear filters
                            </Button>
                          </div>
                        )}
                        {visible.length ? (
                          <div className="expense-table-wrap">
                            <table className="expense-table">
                              <thead>
                                <tr>
                                  <th>Date</th>
                                  <th>Expense</th>
                                  <th>Paid by</th>
                                  <th>Amount</th>
                                  <th>
                                    <span className="sr-only">Details</span>
                                  </th>
                                </tr>
                              </thead>
                              <tbody>
                                {visible.map((e, i) => (
                                  <ExpenseRow
                                    key={e.id}
                                    expense={e}
                                    showMonth={
                                      i === 0 ||
                                      visible[i - 1].date.slice(0, 7) !==
                                        e.date.slice(0, 7)
                                    }
                                    payer={person(e.paidBy)}
                                    onOpen={() =>
                                      setModal({
                                        kind: "expense-detail",
                                        expense: e,
                                      })
                                    }
                                  />
                                ))}
                              </tbody>
                            </table>
                          </div>
                        ) : (
                          <div className="empty-state">
                            <Wallet size={27} />
                            <h3>
                              {detail.expenses.length
                                ? "No matching expenses."
                                : "The first one is on the ledger."}
                            </h3>
                            <p>
                              {detail.expenses.length
                                ? "Try a different search or clear the filters."
                                : "Add the stay, the dinner, or the little things in between."}
                            </p>
                            {!detail.expenses.length && (
                              <Button
                                variant="outline"
                                disabled={detail.group.archived}
                                onClick={() => setModal({ kind: "expense" })}
                              >
                                <Plus size={16} />
                                Add your first expense
                              </Button>
                            )}
                          </div>
                        )}
                      </>
                    ) : tab === "Balances" ? (
                      <>
                        <div className="panel-heading">
                          <h2>Where everyone stands</h2>
                          <p className="muted">
                            Paid minus shared expenses, adjusted for recorded
                            payments.
                          </p>
                        </div>
                        <div className="balance-list">
                          {detail.members.map((m, i) => (
                            <div className="balance-person" key={m.id}>
                              <Avatar name={m.name} index={i} />
                              <span>
                                <strong>
                                  {m.name}
                                  {m.id === user.id ? " (you)" : ""}
                                </strong>
                                <small>
                                  {detail.balances[m.id] > 0
                                    ? "To receive"
                                    : detail.balances[m.id] < 0
                                      ? "To pay"
                                      : "All square"}
                                </small>
                              </span>
                              <strong
                                className={
                                  detail.balances[m.id] >= 0
                                    ? "positive"
                                    : "negative"
                                }
                              >
                                {money(Math.abs(detail.balances[m.id] ?? 0))}
                              </strong>
                            </div>
                          ))}
                        </div>
                        <div className="panel-heading divider-top">
                          <h3>Recorded payments</h3>
                          <p className="muted">
                            Reported by members. Bank transfers are not
                            verified.
                          </p>
                        </div>
                        {detail.settlements.length ? (
                          detail.settlements.map((s) => (
                            <div
                              className={
                                "payment-row" + (s.reversed ? " reversed" : "")
                              }
                              key={s.id}
                            >
                              <span className="payment-icon">
                                <ArrowUpRight size={19} />
                              </span>
                              <div>
                                <strong>
                                  {person(s.from)} paid{" "}
                                  {person(s.to).toLowerCase() === "you"
                                    ? "you"
                                    : person(s.to)}
                                </strong>
                                <small>
                                  {dateLabel(s.date)}
                                  {s.note ? " · " + s.note : ""}
                                  {s.reversed
                                    ? " · Reversed"
                                    : " · Reported payment"}
                                </small>
                              </div>
                              <strong>{money(s.amount)}</strong>
                              {!s.reversed &&
                                (s.createdBy === user.id || owner) && (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    disabled={
                                      actionBusy || detail.group.archived
                                    }
                                    onClick={() =>
                                      action(
                                        () =>
                                          api(
                                            `/groups/${groupId}/settlements/${s.id}`,
                                            {
                                              method: "PATCH",
                                              body: json({
                                                version: s.version,
                                                reverse: true,
                                              }),
                                            },
                                          ),
                                        "Payment reversed. History preserved.",
                                      )
                                    }
                                  >
                                    Reverse
                                  </Button>
                                )}
                            </div>
                          ))
                        ) : (
                          <p className="empty-inline">
                            No payments recorded yet.
                          </p>
                        )}
                      </>
                    ) : tab === "Members" ? (
                      <>
                        <div className="panel-heading">
                          <h2>The people in this plan</h2>
                          <p className="muted">
                            Everyone has their own account and a clear share.
                          </p>
                        </div>
                        {detail.members.map((m, i) => (
                          <div className="member-row" key={m.id}>
                            <Avatar name={m.name} index={i} />
                            <div>
                              <strong>{m.name}</strong>
                              <small>{m.email}</small>
                            </div>
                            <span className="role-label">
                              {m.id === detail.group.ownerId
                                ? "Owner"
                                : detail.group.members.includes(m.id)
                                  ? "Member"
                                  : "Former member"}
                            </span>
                            {owner &&
                              m.id !== user.id &&
                              detail.group.members.includes(m.id) && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  disabled={
                                    actionBusy ||
                                    detail.group.archived ||
                                    detail.balances[m.id] !== 0
                                  }
                                  title={
                                    detail.balances[m.id] !== 0
                                      ? "Settle this member’s balance first."
                                      : undefined
                                  }
                                  onClick={() =>
                                    action(
                                      () =>
                                        api(
                                          `/groups/${groupId}/members/${m.id}`,
                                          { method: "DELETE" },
                                        ),
                                      "Member removed. Historical expenses are preserved.",
                                    )
                                  }
                                >
                                  Remove
                                </Button>
                              )}
                          </div>
                        ))}
                        {owner && (
                          <div className="panel-heading">
                            <Button
                              variant="outline"
                              disabled={detail.group.archived}
                              onClick={() => setModal({ kind: "invite" })}
                            >
                              <Plus size={16} />
                              Invite a friend
                            </Button>
                            <p className="form-hint">
                              A member’s balance must be zero before they can be
                              removed.
                            </p>
                          </div>
                        )}
                      </>
                    ) : (
                      <>
                        <div className="panel-heading">
                          <h2>Every change has a story.</h2>
                          <p className="muted">
                            A permanent record of who changed what.
                          </p>
                        </div>
                        {detail.audit.map((a) => (
                          <div className="activity-row" key={a.id}>
                            <span className="activity-dot" />
                            <div>
                              <strong>
                                {person(a.actorId)}{" "}
                                <span>{a.action.replaceAll(".", " ")}</span>
                              </strong>
                              <small>
                                {new Date(a.createdAt).toLocaleString("en-IN", {
                                  day: "numeric",
                                  month: "short",
                                  hour: "2-digit",
                                  minute: "2-digit",
                                  timeZone: user.timezone,
                                })}
                              </small>
                              <details>
                                <summary>View record</summary>
                                <pre>
                                  {JSON.stringify(
                                    { before: a.before, after: a.after },
                                    null,
                                    2,
                                  )}
                                </pre>
                              </details>
                            </div>
                            <Check size={16} />
                          </div>
                        ))}
                      </>
                    )}
                  </section>
                  <aside className="settle-panel">
                    <div>
                      <h2>Settle up</h2>
                      <p className="muted">A little less to keep track of.</p>
                    </div>
                    <div className="transfer-list">
                      {detail.transfers.length ? (
                        detail.transfers.map((t, i) => (
                          <div className="transfer-row" key={t.from + t.to}>
                            <Avatar name={person(t.from)} index={i} small />
                            <div>
                              <span>
                                {t.from === user.id
                                  ? "You pay"
                                  : person(t.from) + " pays"}
                              </span>
                              <small>
                                {t.to === user.id ? "you" : person(t.to)}
                              </small>
                            </div>
                            <strong
                              className={t.to === user.id ? "positive" : ""}
                            >
                              {money(t.amount)}
                            </strong>
                          </div>
                        ))
                      ) : (
                        <div className="all-square">
                          <Check size={24} />
                          <strong>All square.</strong>
                          <span>Nothing left to settle.</span>
                        </div>
                      )}
                    </div>
                    <Button
                      variant="outline"
                      className="full-width"
                      disabled={detail.group.archived || net >= 0}
                      onClick={() => setModal({ kind: "settle" })}
                    >
                      Record a payment
                      <ArrowUpRight size={15} />
                    </Button>
                    {net >= 0 && detail.transfers.length > 0 && (
                      <p className="form-hint">
                        The sender records their payment from their account.
                      </p>
                    )}
                    <div className="balance-explainer">
                      <ShieldCheck size={20} />
                      <h3>Clear down to the last paisa.</h3>
                      <p>
                        These transfers simplify the group’s balances. You may
                        pay someone other than the original payer. Every share
                        still adds up.
                      </p>
                      <button onClick={() => setTab("Balances")}>
                        See the balance breakdown
                        <ArrowRight size={14} />
                      </button>
                    </div>
                  </aside>
                </div>
                <footer className="ledger-footer">
                  <span>Every expense, accounted for.</span>
                  <span>INR · Indian rupee</span>
                </footer>
              </div>
            ) : (
              <div className="empty-state">
                {groupLoading ? (
                  <>
                    <span className="loading-bar" />
                    <h2>Opening your group…</h2>
                  </>
                ) : (
                  <>
                    <h2>This group isn’t available.</h2>
                    <p>Check the link or ask the owner for an invitation.</p>
                    <Button onClick={() => router.push("/")}>
                      Your groups
                    </Button>
                  </>
                )}
              </div>
            )
          ) : (
            <div className="motion-view" key={nav}>
              <section className="overview-header">
                <div>
                  <h1>
                    {nav === "Activity"
                      ? "The whole picture."
                      : nav === "Groups"
                        ? "Your people. Your plans."
                        : "Good things, shared."}
                  </h1>
                  <p>
                    {nav === "Activity"
                      ? "Open a group’s activity to see its complete change history."
                      : "A home for every trip, table, and little thing in between."}
                  </p>
                </div>
                <Button
                  data-dialog-return
                  onClick={() => setModal({ kind: "new-group" })}
                >
                  <Plus size={18} />
                  Create a group
                </Button>
              </section>
              <section className="groups-overview">
                <div className="panel-heading">
                  <h2>
                    {nav === "Activity" ? "Activity by group" : "Your groups"}
                  </h2>
                  <span className="muted">
                    {groups.length} shared{" "}
                    {groups.length === 1 ? "space" : "spaces"}
                  </span>
                </div>
                {groups.length ? (
                  groups.map((g) => (
                    <button
                      className="overview-group"
                      key={g.id}
                      onClick={() => openGroup(g.id)}
                    >
                      <span
                        className={
                          "group-emblem " +
                          (g.kind === "Home" ? "home-emblem" : "")
                        }
                      >
                        {g.kind === "Home" ? (
                          <House size={26} />
                        ) : (
                          <Plane size={26} />
                        )}
                      </span>
                      <span>
                        <strong>{g.name}</strong>
                        <small>{g.description || "Shared, simply."}</small>
                      </span>
                      <span className="overview-members">
                        <Users size={15} />
                        {g.members.length}{" "}
                        {g.members.length === 1 ? "member" : "members"}
                      </span>
                      {g.demo && <span className="demo-badge">Demo data</span>}
                      {g.archived && (
                        <span className="role-label">Archived</span>
                      )}
                      <ChevronRight size={19} />
                    </button>
                  ))
                ) : (
                  <div className="empty-state">
                    <Users size={30} />
                    <h3>Good company starts here.</h3>
                    <p>
                      Create your first group, then invite the people you share
                      with.
                    </p>
                    <Button onClick={() => setModal({ kind: "new-group" })}>
                      Create your first group
                      <Plus size={16} />
                    </Button>
                  </div>
                )}
              </section>
              <div className="overview-note">
                <ShieldCheck size={21} />
                <p>
                  Fair shares. Clear balances. A history you can trust.
                  <br />
                  <span>
                    Add expenses together, then settle up in fewer steps.
                  </span>
                </p>
              </div>
            </div>
          )}
        </main>
      </div>
      {groupId && detail?.group.id === groupId && (
        <button
          type="button"
          className="assistant-launcher"
          aria-label="Ask Splitzy"
          aria-haspopup="dialog"
          hidden={!!modal || mobile}
          onClick={() => setModal({ kind: "assistant" })}
        >
          <span className="brand-symbol" aria-hidden="true">
            <Square />
            <Square />
          </span>
          <span className="assistant-tooltip" aria-hidden="true">
            Ask Splitzy
          </span>
        </button>
      )}
      {notice && (
        <div
          className={
            "toast" +
            (groupId && detail?.group.id === groupId
              ? " toast-above-assistant"
              : "")
          }
          role="status"
        >
          {notice.expenseAmount !== undefined ? (
            <svg
              key={notice.id}
              className="expense-saved-check"
              aria-hidden="true"
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="m5 12 4 4L19 6" pathLength="1" />
            </svg>
          ) : (
            <Check className="notice-check" size={18} aria-hidden="true" />
          )}
          <span>
            {notice.expenseAmount !== undefined && (
              <strong>{money(notice.expenseAmount)} · </strong>
            )}
            {notice.message}
          </span>
          <button
            aria-label="Dismiss notification"
            onClick={() => setNotice(null)}
          >
            <X size={15} />
          </button>
        </div>
      )}
      <Dialog
        open={!!modal}
        onOpenChange={(open) => {
          if (!open) close();
        }}
        title={title}
        description={
          modal?.kind === "expense"
            ? "The big things and the little things. Share them fairly."
            : modal?.kind === "expense-detail"
              ? "The original entry and each person’s share."
              : undefined
        }
        wide={modal?.kind === "expense"}
      >
        {modal?.kind === "assistant" &&
          groupId &&
          detail?.group.id === groupId && (
            <Assistant
              key={groupId}
              groupId={groupId}
              onSaved={(operation, amount) =>
                refresh(
                  operation === "record_settlement"
                    ? "Payment recorded."
                    : operation === "reverse_expense"
                      ? "Expense reversed."
                      : operation === "update_expense"
                        ? "Expense updated."
                        : "Expense saved.",
                  !operation ||
                    operation === "create_expense" ||
                    operation === "update_expense"
                    ? amount
                    : undefined,
                )
              }
              onViewEvidence={(e) => {
                if (e.groupId !== groupId) return;
                const parsed = querySchema.safeParse(e.query);
                if (!parsed.success) return;
                setEvidenceFilter(parsed.data);
                setSearch("");
                setCategory("All categories");
                setPayer("Everyone");
                setFromDate("");
                setToDate("");
                setTab("Expenses");
                setModal(null);
              }}
            />
          )}
        {modal?.kind === "account" && (
          <AccountSettings
            user={user}
            googleEnabled={googleEnabled}
            whatsappEnabled={!!whatsappNumber}
            returnTo={authReturnTo}
          />
        )}
        {modal?.kind === "new-group" && (
          <GroupForm
            onCancel={close}
            onSaved={async (id) => {
              close();
              await loadGroups();
              openGroup(id);
              notify("Your group is ready. Invite your people.");
            }}
          />
        )}
        {detail && modal?.kind === "edit-group" && (
          <>
            <GroupForm
              detail={detail}
              onCancel={close}
              onSaved={async () => {
                await saved("Group updated.");
              }}
            />
            <div className="settings-danger">
              <h3>
                {detail.group.archived
                  ? "Restore this group"
                  : "Archive this group"}
              </h3>
              <p>
                Your history stays available.{" "}
                {detail.group.archived
                  ? "Allow new expenses again."
                  : "New expenses and payments will be paused."}
              </p>
              <Button
                variant="outline"
                disabled={actionBusy}
                onClick={() =>
                  action(
                    () =>
                      api(`/groups/${groupId}`, {
                        method: "PATCH",
                        body: json({
                          version: detail.group.version,
                          archived: !detail.group.archived,
                        }),
                      }),
                    detail.group.archived
                      ? "Group restored."
                      : "Group archived.",
                  )
                }
              >
                {detail.group.archived ? "Restore group" : "Archive group"}
              </Button>
            </div>
          </>
        )}
        {detail && modal?.kind === "invite" && (
          <InviteForm
            detail={detail}
            onUpdated={() => {
              void refresh();
            }}
          />
        )}
        {detail && modal?.kind === "expense" && (
          <ExpenseEditor
            key={modal.expense?.id ?? "new"}
            detail={detail}
            user={user}
            expense={modal.expense}
            onCancel={close}
            onSaved={(amount) => {
              void saved(
                modal.expense
                  ? "Expense updated."
                  : "Expense added. Everyone’s share is ready.",
                amount,
              );
            }}
          />
        )}
        {detail && modal?.kind === "settle" && (
          <SettlementForm
            detail={detail}
            user={user}
            onCancel={close}
            onSaved={() => {
              void saved("Payment recorded. Your balances are up to date.");
            }}
          />
        )}
        {detail && modal?.kind === "expense-detail" && modal.expense && (
          <div className="expense-detail">
            <div className="detail-amount">
              {money(modal.expense.amount)}
              <span>
                {modal.expense.reversed
                  ? "Reversed · excluded from balances"
                  : `Paid by ${person(modal.expense.paidBy)} · ${dateLabel(modal.expense.date)}`}
              </span>
            </div>
            {modal.expense.parts.map((p, i) => (
              <div className="detail-part" key={i}>
                <strong>
                  {p.label}
                  <span>{money(p.amount)}</span>
                </strong>
                <p>
                  {p.splitType === "EQUAL" ? "Split equally" : "Exact split"} ·{" "}
                  {p.participants.map(person).join(", ")}
                </p>
              </div>
            ))}
            <h3>Each person’s share</h3>
            {modal.expense.allocations.map((a) => (
              <div className="list-line" key={a.userId}>
                <span>{person(a.userId)}</span>
                <strong>{money(a.amount)}</strong>
              </div>
            ))}
            <p className="form-hint">
              Revision {modal.expense.version}. Changes stay in the activity
              history.
            </p>
            {(modal.expense.createdBy === user.id || owner) && (
              <footer className="form-footer">
                <Button
                  variant="ghost"
                  disabled={actionBusy || detail.group.archived}
                  onClick={() => {
                    const e = modal.expense!;
                    void action(
                      () =>
                        api(`/groups/${groupId}/expenses/${e.id}`, {
                          method: "PATCH",
                          body: json({
                            version: e.version,
                            ...(e.reversed
                              ? { restore: true }
                              : { reverse: true }),
                          }),
                        }),
                      e.reversed
                        ? "Expense restored."
                        : "Expense reversed. History preserved.",
                    );
                  }}
                >
                  {modal.expense.reversed
                    ? "Restore expense"
                    : "Reverse expense"}
                </Button>
                {!modal.expense.reversed && (
                  <Button
                    disabled={detail.group.archived}
                    onClick={() =>
                      setModal({ kind: "expense", expense: modal.expense })
                    }
                  >
                    Edit expense
                    <ArrowRight size={16} />
                  </Button>
                )}
              </footer>
            )}
          </div>
        )}
        {modal?.kind === "help" && (
          <div className="stack-form">
            <p>
              Start with a group. Invite your friends, add the expenses you
              share, and let Splitzy calculate every person’s share.
            </p>
            <h3>Positive means you’re owed.</h3>
            <p>
              Balances combine what you paid, what you used, and payments
              already recorded. Suggestions reduce the number of transfers.
            </p>
            <h3>Record payments after sending them.</h3>
            <p>
              Only the sender can record a new payment. Splitzy tracks what
              members report; it doesn’t move money.
            </p>
            <h3>History stays intact.</h3>
            <p>
              Edits keep their previous version. Reversing an expense removes
              its effect from balances without erasing the record.
            </p>
            <Button variant="outline" onClick={close}>
              Got it
              <Check size={16} />
            </Button>
          </div>
        )}
      </Dialog>
    </div>
  );
}
function ExpenseRow({
  expense: e,
  showMonth,
  payer,
  onOpen,
}: {
  expense: Expense;
  showMonth: boolean;
  payer: string;
  onOpen: () => void;
}) {
  return (
    <>
      {showMonth && (
        <tr className="month-row">
          <td colSpan={5}>
            {new Date(e.date + "T12:00:00Z").toLocaleDateString("en-IN", {
              month: "long",
              year: "numeric",
              timeZone: "Asia/Kolkata",
            })}
          </td>
        </tr>
      )}
      <tr className={e.reversed ? "expense-row reversed" : "expense-row"}>
        <td className="date-cell">{dateLabel(e.date)}</td>
        <td>
          <button className="expense-name" onClick={onOpen}>
            <CategoryIcon category={e.category} description={e.description} />
            <span>
              <strong>{e.description}</strong>
              <small>
                {e.category}
                {e.parts.length > 1
                  ? " · " + e.parts.length + " split parts"
                  : ""}
                {e.reversed ? " · Reversed" : ""}
              </small>
            </span>
          </button>
        </td>
        <td className="payer-cell">
          <span>
            <Avatar name={payer} small />
            {payer}
          </span>
        </td>
        <td className="amount-cell">
          <button
            onClick={onOpen}
            aria-label={`View ${e.description}, ${money(e.amount)}`}
          >
            {money(e.amount)}
          </button>
        </td>
        <td className="row-arrow">
          <button onClick={onOpen} aria-label={`Open ${e.description}`}>
            <ChevronRight size={15} />
          </button>
        </td>
      </tr>
    </>
  );
}
