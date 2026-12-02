export const SOURCES = [
  "hh",
  "getmatch",
  "habr",
  "linkedin",
  "telegram",
  "hirify",
  "geekjob",
  "email",
  "company_site",
  "qa",
];
export const MEDIA = [
  "application",
  "profile",
  "post",
  "referral",
  "message",
  "test",
];
export const EVENTS = [
  "page_view",
  "project_page_view",
  "project_case_view",
  "project_case_open",
  "project_contact_click",
  "project_download_cv",
  "project_faq_open",
  "project_case_filter",
  "project_role_entry",
  "project_cta_click",
];
export const QUEUE_MAX = 20;
export const FAQ_MAX = 7;
export const CHOICE = "project_portfolio_analytics_v1";
export function campaign(search) {
  const p = new URLSearchParams(search);
  return SOURCES.includes(p.get("utm_source")) &&
    MEDIA.includes(p.get("utm_medium"))
    ? {
        campaign_source: p.get("utm_source"),
        campaign_medium: p.get("utm_medium"),
      }
    : {};
}
export function privacySignal(nav) {
  return (
    ["1", 1, "yes"].includes(nav.doNotTrack) ||
    nav.globalPrivacyControl === true
  );
}
export function legacyDenied(storage) {
  try {
    return (
      JSON.parse(storage.getItem("portfolio_analytics_v1") || "null")?.value ===
      "denied"
    );
  } catch {
    return true;
  }
}
export function isBlocked(nav, storage) {
  if (privacySignal(nav) || legacyDenied(storage)) return true;
  try {
    return storage.getItem(CHOICE) === "denied";
  } catch {
    return true;
  }
}
export function validConfig(config) {
  return (
    !!config &&
    typeof config === "object" &&
    typeof config.hostname === "string" &&
    /^[a-z0-9.-]+$/.test(config.hostname) &&
    typeof config.base === "string" &&
    config.base.startsWith("/") &&
    config.base.endsWith("/") &&
    Array.isArray(config.paths) &&
    config.paths.length > 0 &&
    config.paths.every(
      (path) => typeof path === "string" && path.startsWith(config.base),
    ) &&
    Array.isArray(config.cases) &&
    config.cases.every(
      (id) => typeof id === "string" && /^[a-z0-9-]+$/.test(id),
    ) &&
    /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(config.website || "") &&
    ["ru", "en"].includes(config.language) &&
    (!config.caseId || config.cases.includes(config.caseId))
  );
}
export function context(config, loc) {
  if (
    loc.protocol !== "https:" ||
    loc.hostname !== config.hostname ||
    !config.paths.includes(loc.pathname)
  )
    return null;
  const lang = loc.pathname.slice(config.base.length).split("/")[0];
  return {
    portfolio_variant: "project",
    content_language: ["ru", "en"].includes(lang) ? lang : "unknown",
    ...campaign(loc.search),
  };
}
export function safeEvent(config, name, input = {}) {
  input =
    input && typeof input === "object" && !Array.isArray(input) ? input : {};
  if (!Array.isArray(config?.cases) || !EVENTS.includes(name)) return null;
  const clean = {};
  if (config.cases.includes(input.case_id)) clean.case_id = input.case_id;
  if (["email", "telegram", "linkedin"].includes(input.channel))
    clean.channel = input.channel;
  if (["short", "full"].includes(input.variant)) clean.variant = input.variant;
  if (
    ["delivery", "technical", "planning", "team", "all"].includes(input.group)
  )
    clean.group = input.group;
  if (
    Number.isInteger(input.question) &&
    input.question >= 0 &&
    input.question < FAQ_MAX
  )
    clean.question = input.question;
  if (["hr", "hiring_manager"].includes(input.audience))
    clean.audience = input.audience;
  if (
    name.includes("case_") &&
    name !== "project_case_filter" &&
    !clean.case_id
  )
    return null;
  if (name === "project_contact_click" && !clean.channel) return null;
  if (name === "project_download_cv" && !clean.variant) return null;
  if (name === "project_case_filter" && !clean.group) return null;
  if (name === "project_faq_open" && clean.question === undefined) return null;
  if (name === "project_role_entry" && !clean.audience) return null;
  return clean;
}
export function campaignLink(config, loc, href) {
  try {
    const c = campaign(loc.search),
      u = new URL(href, loc.href);
    if (u.searchParams.has("utm_source") || u.searchParams.has("utm_medium"))
      return href;
    if (
      !c.campaign_source ||
      u.origin !== loc.origin ||
      !config.paths.includes(u.pathname) ||
      !u.pathname.startsWith(config.base) ||
      href.startsWith("#")
    )
      return href;
    u.searchParams.set("utm_source", c.campaign_source);
    u.searchParams.set("utm_medium", c.campaign_medium);
    return u.href;
  } catch {
    return href;
  }
}
export function init(win, doc, nav, loc, storage) {
  const node = doc.getElementById("project-config");
  if (!node) return;
  let config;
  try {
    config = JSON.parse(node.textContent);
  } catch {
    return;
  }
  if (!validConfig(config)) return;
  const ctx = context(config, loc);
  let ready = false;
  let failed = false;
  let storageFailed = false;
  let sessionDenied = false;
  const queue = [];
  const blocked = () => sessionDenied || isBlocked(nav, storage);
  function payload(name, input = {}) {
    name = name === undefined ? "page_view" : name;
    const data = safeEvent(config, name, input);
    if (!ctx || data === null || blocked() || failed) return null;
    const query = ctx.campaign_source
      ? "?" +
        new URLSearchParams({
          utm_source: ctx.campaign_source,
          utm_medium: ctx.campaign_medium,
        }).toString()
      : "";
    const base = {
      website: config.website,
      hostname: config.hostname,
      url: loc.pathname + query,
      referrer: "",
      title: "Project and delivery portfolio",
    };
    return name === "page_view"
      ? base
      : { ...base, name, data: { ...ctx, ...data } };
  }
  function track(name, input = {}) {
    const p = payload(name, input);
    if (!p || failed) return;
    if (ready) send(p);
    else if (queue.length < QUEUE_MAX) queue.push(p);
  }
  function send(value) {
    try {
      const result = win.umami.track(value);
      if (result?.catch) result.catch(() => {});
    } catch {
      failed = true;
      queue.length = 0;
      updatePrivacy();
    }
  }
  function updatePrivacy() {
    const b = doc.getElementById("analytics-toggle");
    if (!b) return;
    const denied = blocked();
    const signal = privacySignal(nav);
    const legacy = legacyDenied(storage);
    b.disabled = signal || legacy || storageFailed || failed || !ctx;
    b.textContent =
      config.language === "ru"
        ? denied
          ? "Включить аналитику"
          : "Выключить аналитику"
        : denied
          ? "Turn analytics on"
          : "Turn analytics off";
    if (signal)
      b.textContent =
        config.language === "ru"
          ? "Выключено в браузере"
          : "Disabled by browser";
    else if (legacy)
      b.textContent =
        config.language === "ru"
          ? "Выключено в общих настройках"
          : "Disabled in shared settings";
    if (storageFailed)
      b.textContent =
        config.language === "ru"
          ? "Выключено для этой страницы"
          : "Off for this page";
    if (failed)
      b.textContent =
        config.language === "ru"
          ? "Сервис аналитики недоступен"
          : "Analytics service unavailable";
    if (!ctx)
      b.textContent =
        config.language === "ru"
          ? "Аналитика неактивна в предпросмотре"
          : "Analytics inactive in preview";
  }
  updatePrivacy();
  // Umami's documented before-send interface is (type, payload).
  // Verified against the cloud client on 2026-12-02 and docs.umami.is/docs/tracker-configuration.
  // Only the reduced event schema and a known path can leave this page.
  win.projectBeforeSend = (type, p) =>
    type === "event" &&
    p?.website === config.website &&
    p?.hostname === config.hostname
      ? payload(p.name, p.data)
      : null;
  if (ctx && !blocked()) {
    const script = doc.createElement("script");
    script.async = true;
    script.src = "https://cloud.umami.is/script.js";
    script.setAttribute("data-website-id", config.website);
    script.setAttribute("data-auto-track", "false");
    script.setAttribute("data-errors", "false");
    script.setAttribute("data-performance", "false");
    script.setAttribute("data-do-not-track", "true");
    script.setAttribute("data-domains", config.hostname);
    script.setAttribute("data-before-send", "projectBeforeSend");
    script.onload = () => {
      if (!win.umami?.track) return;
      ready = true;
      track("page_view");
      track("project_page_view");
      if (config.caseId) track("project_case_view", { case_id: config.caseId });
      for (const item of queue.splice(0)) {
        if (!blocked() && !failed) send(item);
      }
    };
    script.onerror = () => {
      failed = true;
      queue.length = 0;
      updatePrivacy();
    };
    doc.head.append(script);
  }
  if (ctx)
    doc.querySelectorAll("a[href]").forEach((a) => {
      if (!a.hasAttribute("download"))
        a.setAttribute(
          "href",
          campaignLink(config, loc, a.getAttribute("href")),
        );
    });
  doc.addEventListener("click", (event) => {
    const target = event.target.closest?.("a,button");
    if (!target) return;
    if (target.id === "analytics-toggle") {
      if (target.disabled) return;
      const next = blocked() ? "enabled" : "denied";
      try {
        storage.setItem(CHOICE, next);
      } catch {
        storageFailed = true;
        sessionDenied = true;
      }
      queue.length = 0;
      updatePrivacy();
      if (ctx && !blocked() && !ready) loc.reload();
      return;
    }
    if (target.dataset.cta) track("project_cta_click");
    if (target.dataset.caseOpen)
      track("project_case_open", { case_id: target.dataset.caseOpen });
    if (target.dataset.download)
      track("project_download_cv", { variant: target.dataset.download });
    if (target.dataset.contact)
      track("project_contact_click", { channel: target.dataset.contact });
    if (target.dataset.audience)
      track("project_role_entry", { audience: target.dataset.audience });
  });
  doc.querySelectorAll("[data-faq]").forEach((item) =>
    item.addEventListener("toggle", () => {
      if (item.open)
        track("project_faq_open", { question: Number(item.dataset.faq) });
    }),
  );
  const form = doc.getElementById("case-filters");
  if (form) {
    form.hidden = false;
    const query = doc.getElementById("case-search"),
      group = doc.getElementById("case-group"),
      cards = Array.from(doc.querySelectorAll("[data-case-card]")),
      count = doc.getElementById("case-count"),
      empty = doc.getElementById("case-empty");
    function filter() {
      const term = query.value.trim().toLocaleLowerCase();
      let shown = 0;
      for (const card of cards) {
        card.hidden =
          !(group.value === "all" || group.value === card.dataset.group) ||
          !card.textContent.toLocaleLowerCase().includes(term);
        if (!card.hidden) shown++;
      }
      count.textContent =
        (config.language === "ru" ? "Показано кейсов: " : "Cases shown: ") +
        shown;
      empty.hidden = shown !== 0;
    }
    query.addEventListener("input", filter);
    group.addEventListener("change", () => {
      filter();
      track("project_case_filter", { group: group.value });
    });
  }
}
if (typeof window !== "undefined" && typeof document !== "undefined") {
  let storage;
  try {
    storage = window.localStorage;
  } catch {
    storage = {
      getItem() {
        throw Error("Storage unavailable");
      },
      setItem() {
        throw Error("Storage unavailable");
      },
    };
  }
  init(window, document, navigator, location, storage);
}
