(() => {
  "use strict";

  /* =========================================================
     Constants
     ========================================================= */

  const NOTES_KEY = "nota.notes.v1";
  const THEME_KEY = "nota.theme";
  const PREFS_KEY = "nota.prefs.v1";
  const FLASH_KEY = "nota.flash";
  const NAV_DIR_KEY = "nota.navDir";
  const BASE_TITLE = document.title;
  const ALARM_GRACE = 15 * 60 * 1000;
  const TONES = ["wood", "signal", "bell"];
  const SHORT_MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
  const FULL_MONTHS = ["JANUARY", "FEBRUARY", "MARCH", "APRIL", "MAY", "JUNE", "JULY", "AUGUST", "SEPTEMBER", "OCTOBER", "NOVEMBER", "DECEMBER"];
  const WEEKDAYS_FULL = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];
  const WEEKDAYS_SHORT = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
  const PAGE = document.body.dataset.page || "home";
  const PAGE_INDEX = Number(document.body.dataset.pageIndex ?? -1);
  const PAGE_ORDER = ["index.html", "notes.html", "calendar.html"];

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

  const common = {
    main: $(".main"),
    sideClock: $("#sideClock"),
    sideSec: $("#sideSec"),
    sideDate: $("#sideDate"),
    footYear: $("#footYear"),
    heroYear: $("#heroYear"),
    heroTime: $("#heroTime"),
    heroDay: $("#heroDay"),
    heroMonth: $("#heroMonth"),
    heroYearNum: $("#heroYearNum"),
    heroWeekday: $("#heroWeekday"),
    nextCountdown: $("#nextCountdown"),
    confirmDialog: $("#confirmDialog"),
    confirmTitle: $("#confirmTitle"),
    confirmText: $("#confirmText"),
    confirmCancel: $("#confirmCancel"),
    confirmOk: $("#confirmOk"),
    alarmOverlay: $("#alarmOverlay"),
    alarmTime: $("#alarmTime"),
    alarmTitle: $("#alarmTitle"),
    alarmDate: $("#alarmDate"),
    snoozeBtn: $("#snoozeBtn"),
    alarmDoneBtn: $("#alarmDoneBtn"),
    alarmDismiss: $("#alarmDismiss"),
    toast: $("#toast"),
    toastMsg: $("#toastMsg"),
    backTop: $("#backTop")
  };

  const notifyButtons = $$("[data-notify]");
  const themeButtons = $$("[data-theme-toggle]");
  const allDialogs = [common.confirmDialog];

  const state = {
    notes: [],
    prefs: { lastOffset: 15, lastTone: "wood" },
    statusKey: "",
    lastDayKey: null,
    nextId: null,
    filter: "all",
    query: "",
    selectedDate: null,
    notesCalCursor: firstOfMonth(new Date()),
    emptyAction: null,
    confirmAction: null,
    toastTimer: null,
    searchScrollTimer: null,
    audioCtx: null,
    ringTimer: null,
    currentAlarmId: null,
    alarmHideTimer: null,
    lastFocused: null,
    navigating: false,
    mutedTitle: null
  };

  let refreshPage = () => {};
  let focusSearch = null;

  /* =========================================================
     Boot
     ========================================================= */

  init();

  function init() {
    state.notes = loadNotes();
    state.prefs = loadPrefs();
    applyTheme(document.documentElement.dataset.theme === "dark" ? "dark" : "light", false);

    bindCommon();
    initPage();
    setupNavLinks();
    setupSwipe();
    setupPageEnter();
    updateClocks(new Date());
    updateNavCounts();
    showFlash();
    state.statusKey = getStatusKey(new Date());

    window.setInterval(tick, 1000);
    window.setTimeout(checkAlarms, 900);
  }

  function initPage() {
    if (PAGE === "home") initHome();
    else if (PAGE === "notes") initNotes();
    else if (PAGE === "calendar") initCalendar();
    else if (PAGE === "editor") initEditor();
  }

  /* =========================================================
     Storage
     ========================================================= */

  function loadNotes() {
    try {
      const raw = localStorage.getItem(NOTES_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      const seen = new Set();
      return parsed.map(normalizeNote).filter((note) => {
        if (!note || seen.has(note.id)) return false;
        seen.add(note.id);
        return true;
      });
    } catch (error) {
      return [];
    }
  }

  function normalizeNote(raw) {
    if (!raw || typeof raw !== "object") return null;

    const title = String(raw.title ?? "").trim().slice(0, 80);
    const start = new Date(String(raw.start ?? ""));
    if (!title || Number.isNaN(start.getTime())) return null;

    const alarmRaw = raw.alarm && typeof raw.alarm === "object" ? raw.alarm : {};
    const numericOffset = Number(alarmRaw.offset);
    const offset = Number.isFinite(numericOffset)
      ? Math.max(0, Math.min(10080, Math.round(numericOffset)))
      : 15;
    const tone = TONES.includes(alarmRaw.tone) ? alarmRaw.tone : "wood";
    const completedAt = raw.completedAt && !Number.isNaN(new Date(raw.completedAt).getTime())
      ? new Date(raw.completedAt).toISOString()
      : null;
    const snoozeDate = alarmRaw.snoozeUntil ? new Date(alarmRaw.snoozeUntil) : null;

    return {
      id: String(raw.id || uid()),
      title,
      body: String(raw.body ?? "").slice(0, 1200),
      start: toLocalInput(start),
      createdAt: validIso(raw.createdAt) || new Date().toISOString(),
      updatedAt: validIso(raw.updatedAt) || new Date().toISOString(),
      completed: Boolean(raw.completed),
      completedAt: raw.completed ? completedAt : null,
      alarm: {
        enabled: alarmRaw.enabled === true,
        offset,
        tone,
        fired: Boolean(alarmRaw.fired),
        snoozeUntil: snoozeDate && !Number.isNaN(snoozeDate.getTime()) ? snoozeDate.toISOString() : null
      }
    };
  }

  function saveNotes(showError = true) {
    try {
      localStorage.setItem(NOTES_KEY, JSON.stringify(state.notes));
      return true;
    } catch (error) {
      if (showError) showToast("无法写入本地存储，请检查浏览器的存储权限。", 5200);
      return false;
    }
  }

  function loadPrefs() {
    const fallback = { lastOffset: 15, lastTone: "wood" };
    try {
      const raw = JSON.parse(localStorage.getItem(PREFS_KEY) || "null");
      if (!raw || typeof raw !== "object") return fallback;
      const offset = Number(raw.lastOffset);
      return {
        lastOffset: [0, 5, 15, 30, 60, 1440].includes(offset) ? offset : 15,
        lastTone: TONES.includes(raw.lastTone) ? raw.lastTone : "wood"
      };
    } catch (error) {
      return fallback;
    }
  }

  function savePrefs() {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(state.prefs));
    } catch (error) {}
  }

  function setFlash(message) {
    try {
      sessionStorage.setItem(FLASH_KEY, message);
    } catch (error) {}
  }

  function showFlash() {
    let message = null;
    try {
      message = sessionStorage.getItem(FLASH_KEY);
      sessionStorage.removeItem(FLASH_KEY);
    } catch (error) {}
    if (message) window.setTimeout(() => showToast(message), 280);
  }

  /* =========================================================
     Common UI: theme, notification, toast
     ========================================================= */

  function applyTheme(theme, persist = true) {
    const next = theme === "dark" ? "dark" : "light";
    document.documentElement.dataset.theme = next;
    if (persist) {
      try {
        localStorage.setItem(THEME_KEY, next);
      } catch (error) {}
    }

    themeButtons.forEach((button) => {
      const label = next === "dark" ? "切换到浅色模式" : "切换到深色模式";
      button.setAttribute("aria-label", label);
      button.setAttribute("title", label);
    });

    const meta = $('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", next === "dark" ? "#111110" : "#f1f0eb");
  }

  function toggleTheme() {
    applyTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark", true);
  }

  function notifyPermission() {
    if (!("Notification" in window)) return "unsupported";
    return Notification.permission;
  }

  function updateNotifyUI() {
    const permission = notifyPermission();
    const granted = permission === "granted";
    const denied = permission === "denied" || permission === "unsupported";

    notifyButtons.forEach((button) => {
      button.classList.toggle("is-granted", granted);
      button.classList.toggle("is-denied", denied);
      const labelNode = $("[data-notify-label]", button);
      if (labelNode) {
        labelNode.textContent = granted
          ? "系统通知已开启"
          : permission === "denied"
            ? "通知已被浏览器阻止"
            : permission === "unsupported"
              ? "浏览器不支持系统通知"
              : "开启系统通知";
      }
      button.setAttribute(
        "aria-label",
        granted
          ? "系统通知已开启"
          : permission === "denied"
            ? "通知已被浏览器阻止"
            : permission === "unsupported"
              ? "当前浏览器不支持系统通知"
              : "开启系统通知"
      );
      button.setAttribute("title", granted ? "系统通知已开启" : "系统通知");
    });
  }

  async function requestNotifications() {
    const permission = notifyPermission();
    if (permission === "unsupported") {
      showToast("当前浏览器不支持系统通知，请使用站内闹铃或导入日历。");
      return;
    }
    if (permission === "granted") {
      showToast("系统通知已经开启。");
      updateNotifyUI();
      return;
    }
    if (permission === "denied") {
      showToast("通知已被浏览器阻止，请在站点设置中重新允许通知。", 4800);
      updateNotifyUI();
      return;
    }

    try {
      const result = await Notification.requestPermission();
      updateNotifyUI();
      showToast(
        result === "granted"
          ? "系统通知已开启，闹铃时会同步提醒。"
          : "未开启系统通知。站内闹铃仍可正常使用。",
        3800
      );
    } catch (error) {
      showToast("无法请求通知权限，请稍后再试。");
    }
  }

  function showSystemNotification(note) {
    if (document.visibilityState === "visible") return;
    if (notifyPermission() !== "granted") return;

    try {
      const notification = new Notification(`闹铃 · ${note.title}`, {
        body: `${formatDateTimeLong(new Date(note.start))}${note.body ? " · " + note.body : ""}`,
        tag: note.id,
        requireInteraction: true
      });
      notification.onclick = () => {
        try {
          window.focus();
        } catch (error) {}
        notification.close();
      };
      window.setTimeout(() => {
        try {
          notification.close();
        } catch (error) {}
      }, 20000);
    } catch (error) {}
  }

  function showToast(message, duration = 3200) {
    if (!common.toast) return;
    window.clearTimeout(state.toastTimer);
    common.toast.classList.remove("is-visible");
    common.toastMsg.textContent = message;

    window.requestAnimationFrame(() => {
      common.toast.classList.add("is-visible");
    });

    state.toastTimer = window.setTimeout(() => {
      common.toast.classList.remove("is-visible");
    }, duration);
  }

  /* =========================================================
     Clock & periodic refresh
     ========================================================= */

  function tick() {
    const now = new Date();
    const dayChanged = updateClocks(now);
    updateCountdowns(now);
    updateNextCountdown(now);

    const nextStatusKey = getStatusKey(now);
    let needsRefresh = dayChanged;
    if (nextStatusKey !== state.statusKey) {
      state.statusKey = nextStatusKey;
      needsRefresh = true;
    }

    if (needsRefresh) {
      updateNavCounts();
      refreshPage();
    }

    checkAlarms();
  }

  function updateClocks(now) {
    const key = dayKey(now);
    const dayChanged = Boolean(state.lastDayKey && state.lastDayKey !== key);
    state.lastDayKey = key;

    const hh = pad(now.getHours());
    const mm = pad(now.getMinutes());
    const ss = pad(now.getSeconds());

    if (common.sideClock) common.sideClock.textContent = `${hh}:${mm}`;
    if (common.sideSec) common.sideSec.textContent = `:${ss}`;
    if (common.sideDate) {
      common.sideDate.textContent = `${now.getFullYear()}.${pad(now.getMonth() + 1)}.${pad(now.getDate())} · ${WEEKDAYS_SHORT[now.getDay()]}`;
    }

    if (common.heroTime) common.heroTime.textContent = `${hh}:${mm}:${ss}`;
    if (common.heroDay) common.heroDay.textContent = pad(now.getDate());
    if (common.heroMonth) common.heroMonth.textContent = FULL_MONTHS[now.getMonth()];
    if (common.heroYearNum) common.heroYearNum.textContent = String(now.getFullYear());
    if (common.heroWeekday) common.heroWeekday.textContent = WEEKDAYS_FULL[now.getDay()];
    if (common.heroYear) common.heroYear.textContent = String(now.getFullYear());
    if (common.footYear) common.footYear.textContent = String(now.getFullYear());

    return dayChanged;
  }

  function updateCountdowns(now) {
    const noteMap = new Map(state.notes.map((note) => [note.id, note]));
    $$("[data-countdown-id]").forEach((node) => {
      const note = noteMap.get(node.dataset.countdownId);
      if (!note) return;
      node.textContent = noteCountdown(note, now);
      node.classList.toggle(
        "is-overdue",
        !note.completed && new Date(note.start).getTime() <= now.getTime()
      );
    });
  }

  function updateNextCountdown(now) {
    if (!state.nextId || !common.nextCountdown) return;
    const note = state.notes.find((item) => item.id === state.nextId);
    if (!note) return;
    common.nextCountdown.textContent = relativeFuture(new Date(note.start), now);
  }

  function getStatusKey(now) {
    return state.notes.map((note) => {
      const hasStarted = new Date(note.start).getTime() <= now.getTime();
      return `${note.id}:${note.completed ? 1 : 0}:${hasStarted ? 1 : 0}`;
    }).join("|");
  }

  function updateNavCounts() {
    const total = pad(state.notes.length);
    $$("[data-total-count]").forEach((node) => {
      node.textContent = total;
    });

    $$("[data-nav-index]").forEach((link) => {
      const index = Number(link.dataset.navIndex);
      const active = index === PAGE_INDEX;
      link.classList.toggle("is-active", active);
      if (active) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    });
  }

  /* =========================================================
     Navigation, swipe and page transitions
     ========================================================= */

  function setupNavLinks() {
    $$("[data-nav-index]").forEach((link) => {
      link.addEventListener("click", (event) => {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        const targetIndex = Number(link.dataset.navIndex);
        if (!Number.isFinite(targetIndex)) return;

        event.preventDefault();

        if (targetIndex === PAGE_INDEX) {
          window.scrollTo({ top: 0, behavior: "smooth" });
          return;
        }

        navigateWithDirection(link.href, targetIndex > PAGE_INDEX ? "next" : "prev");
      });
    });
  }

  function navigateWithDirection(url, direction) {
    if (state.navigating) return;
    state.navigating = true;

    try {
      sessionStorage.setItem(NAV_DIR_KEY, direction);
    } catch (error) {}

    if (common.main) {
      common.main.classList.add(direction === "next" ? "page-leave-next" : "page-leave-prev");
    }

    window.setTimeout(() => {
      window.location.href = url;
    }, 150);
  }

  function setupPageEnter() {
    let direction = null;
    try {
      direction = sessionStorage.getItem(NAV_DIR_KEY);
      sessionStorage.removeItem(NAV_DIR_KEY);
    } catch (error) {}

    if (!common.main) return;
    if (direction === "next") common.main.classList.add("page-enter-next");
    else if (direction === "prev") common.main.classList.add("page-enter-prev");
    else common.main.classList.add("page-enter-fade");
  }

  function setupSwipe() {
    if (!Number.isFinite(PAGE_INDEX) || PAGE_INDEX < 0 || PAGE_INDEX > 2) return;

    let startX = 0;
    let startY = 0;
    let tracking = false;
    let invalid = false;

    const excluded = (target) => (
      !target
      || target.closest("input, textarea, select, [contenteditable], .mobile-filterbar, .topbar, .bottom-nav, .export-panel")
    );

    document.addEventListener("touchstart", (event) => {
      tracking = false;
      invalid = false;
      if (event.touches.length !== 1) return;
      if (state.navigating || anyDialogOpen() || !common.alarmOverlay.hidden && common.alarmOverlay.open) return;

      const touch = event.touches[0];
      if (touch.clientX < 24 || touch.clientX > window.innerWidth - 24) return;
      if (excluded(event.target)) return;

      startX = touch.clientX;
      startY = touch.clientY;
      tracking = true;
    }, { passive: true });

    document.addEventListener("touchend", (event) => {
      if (!tracking || invalid) {
        tracking = false;
        return;
      }
      tracking = false;
      if (!event.changedTouches.length) return;

      const touch = event.changedTouches[0];
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;

      if (Math.abs(dx) < 65 || Math.abs(dx) < Math.abs(dy) * 1.45) return;

      if (dx < 0 && PAGE_INDEX < PAGE_ORDER.length - 1) {
        navigateWithDirection(PAGE_ORDER[PAGE_INDEX + 1], "next");
      } else if (dx > 0 && PAGE_INDEX > 0) {
        navigateWithDirection(PAGE_ORDER[PAGE_INDEX - 1], "prev");
      }
    }, { passive: true });

    document.addEventListener("touchcancel", () => {
      tracking = false;
    }, { passive: true });

    document.addEventListener("touchmove", (event) => {
      if (!tracking || event.touches.length !== 1) return;
      const touch = event.touches[0];
      if (Math.abs(touch.clientX - startX) > Math.abs(touch.clientY - startY) * 2.2) {
        invalid = false;
      }
    }, { passive: true });
  }

  /* =========================================================
     Common bindings, dialogs and keyboard
     ========================================================= */

  function bindCommon() {
    themeButtons.forEach((button) => button.addEventListener("click", toggleTheme));
    notifyButtons.forEach((button) => button.addEventListener("click", requestNotifications));

    if (common.backTop) {
      common.backTop.addEventListener("click", () => window.scrollTo({ top: 0, behavior: "smooth" }));
    }

    allDialogs.forEach((dialog) => {
      dialog.addEventListener("click", (event) => {
        if (event.target === dialog) dialog.close();
      });
      dialog.addEventListener("close", () => {
        if (dialog === common.confirmDialog) state.confirmAction = null;
        syncBodyLock();
      });
    });

    if (common.confirmCancel) {
      common.confirmCancel.addEventListener("click", () => common.confirmDialog.close());
    }
    if (common.confirmOk) {
      common.confirmOk.addEventListener("click", () => {
        const action = state.confirmAction;
        state.confirmAction = null;
        common.confirmDialog.close();
        if (typeof action === "function") action();
      });
    }

    bindAlarmEvents();

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        if (common.alarmOverlay.open) {
          event.preventDefault();
          closeAlarm();
          return;
        }
      }

      if (anyDialogOpen() || common.alarmOverlay.open) return;

      const typing = isTypingTarget(event.target);
      if (PAGE === "notes" && event.key === "/" && !typing && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        if (focusSearch) focusSearch();
      } else if ((event.key === "n" || event.key === "N") && !typing
        && !event.metaKey && !event.ctrlKey && !event.altKey && !event.repeat) {
        if (PAGE !== "editor") {
          event.preventDefault();
          window.location.href = "editor.html";
        }
      }
    });

    document.addEventListener("pointerdown", unlockAudio, { once: true, passive: true });
    document.addEventListener("keydown", unlockAudio, { once: true });

    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) {
        tick();
        updateNotifyUI();
      }
    });

    window.addEventListener("focus", updateNotifyUI);
    window.addEventListener("resize", () => {
      if (window.innerWidth > 980) closeMobileSearch();
    });
  }

  function openConfirm(title, text, okLabel, callback) {
    state.confirmAction = callback;
    common.confirmTitle.textContent = title;
    common.confirmText.textContent = text;
    common.confirmOk.textContent = okLabel;
    if (!common.confirmDialog.open) common.confirmDialog.showModal();
    syncBodyLock();
  }

  function anyDialogOpen() {
    return Boolean(document.querySelector("dialog[open]"));
  }

  function syncBodyLock() {
    document.body.classList.toggle("locked", anyDialogOpen());
  }

  function closeMobileSearch() {
    const topbar = $("#topbar");
    const searchToggle = $("#searchToggle");
    const searchInput = $("#searchInput");
    if (!topbar || !topbar.classList.contains("search-open")) return;
    topbar.classList.remove("search-open");
    if (searchToggle) searchToggle.setAttribute("aria-expanded", "false");
    if (searchInput) searchInput.blur();
  }

  /* =========================================================
     Home page
     ========================================================= */

  function initHome() {
    const home = {
      upcomingList: $("#homeUpcomingList"),
      upcomingCount: $("#homeUpcomingCount"),
      empty: $("#homeEmpty"),
      emptyTitle: $(".home-empty-title"),
      emptyText: $(".home-empty-text"),
      nextTitle: $("#nextTitle"),
      nextDate: $("#nextDate"),
      nextAction: $("#nextAction")
    };

    refreshPage = renderHome;
    renderHome();
  }

  function renderHome() {
    const now = new Date();
    const counts = getCounts(now);

    $$("[data-home-upcoming]").forEach((node) => { node.textContent = pad(counts.upcoming); });
    $$("[data-home-overdue]").forEach((node) => { node.textContent = pad(counts.overdue); });
    $$("[data-home-completed]").forEach((node) => { node.textContent = pad(counts.completed); });

    const upcoming = state.notes
      .filter((note) => !note.completed && new Date(note.start).getTime() >= now.getTime())
      .sort((a, b) => new Date(a.start) - new Date(b.start));

    const next = upcoming[0] || null;
    state.nextId = next ? next.id : null;

    const nextTitle = $("#nextTitle");
    const nextDate = $("#nextDate");
    const nextAction = $("#nextAction");

    if (next) {
      const start = new Date(next.start);
      nextTitle.textContent = next.title;
      nextTitle.classList.remove("is-empty");
      nextTitle.href = `editor.html?id=${encodeURIComponent(next.id)}`;
      nextDate.textContent = `${formatShortDate(start)} ${WEEKDAYS_SHORT[start.getDay()]} · ${formatTime(start)}`;
      nextAction.innerHTML = '查看 <span aria-hidden="true">→</span>';
      nextAction.href = `editor.html?id=${encodeURIComponent(next.id)}`;
      if (common.nextCountdown) common.nextCountdown.textContent = relativeFuture(start, now);
    } else {
      nextTitle.textContent = "暂无安排，写下第一件事。";
      nextTitle.classList.add("is-empty");
      nextTitle.href = "editor.html";
      nextDate.textContent = "—";
      nextAction.innerHTML = '新建 <span aria-hidden="true">→</span>';
      nextAction.href = "editor.html";
      if (common.nextCountdown) common.nextCountdown.textContent = "—";
    }

    const preview = upcoming.slice(0, 4);
    const list = $("#homeUpcomingList");
    const empty = $("#homeEmpty");
    const count = $("#homeUpcomingCount");

    if (count) count.textContent = `${counts.upcoming} 条`;

    if (preview.length) {
      if (empty) empty.hidden = true;
      list.innerHTML = preview.map((note) => {
        const start = new Date(note.start);
        return `
          <a class="home-note" href="editor.html?id=${encodeURIComponent(note.id)}">
            <span class="home-note-date"><strong>${pad(start.getDate())}</strong><span>${SHORT_MONTHS[start.getMonth()]}</span></span>
            <span class="home-note-copy">
              <span class="home-note-title">${escapeHTML(note.title)}</span>
              <span class="home-note-meta">${WEEKDAYS_SHORT[start.getDay()]} · ${formatTime(start)} · ${note.alarm.enabled ? offsetLabel(note.alarm.offset) + "闹铃" : "未设闹铃"}</span>
            </span>
            <span class="home-note-count" data-countdown-id="${escapeHTML(note.id)}">${relativeFuture(start, now)}</span>
          </a>
        `;
      }).join("");
    } else {
      list.innerHTML = "";
      if (empty) {
        empty.hidden = false;
        const title = empty.querySelector(".home-empty-title");
        const text = empty.querySelector(".home-empty-text");
        if (!state.notes.length) {
          if (title) title.textContent = "还没有记事。";
          if (text) text.textContent = "写下一件想做的事，给它一个确定的时间。";
        } else {
          if (title) title.textContent = "接下来没有安排。";
          if (text) text.textContent = "已过期和已完成的事情，可以在记事页里回看。";
        }
      }
    }

    updateNavCounts();
  }

  /* =========================================================
     Notes page
     ========================================================= */

  function initNotes() {
    const notes = {
      topbar: $("#topbar"),      searchInput: $("#searchInput"),
      searchClear: $("#searchClear"),
      searchToggle: $("#searchToggle"),
      noteList: $("#noteList"),
      emptyState: $("#emptyState"),
      emptyIndex: $("#emptyIndex"),
      emptyTitle: $("#emptyTitle"),
      emptyText: $("#emptyText"),
      loadDemoBtn: $("#loadDemoBtn"),
      dateChip: $("#dateChip"),
      dateChipLabel: $("#dateChipLabel"),
      resultCount: $("#resultCount"),
      timeline: $("#timeline"),
      calMonth: $("#calMonth"),
      calYear: $("#calYear"),
      calGrid: $("#calGrid")
    };

    state.notesCalCursor = firstOfMonth(new Date());
    const dateParam = new URLSearchParams(window.location.search).get("date");
    if (dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
      state.selectedDate = dateParam;
      state.notesCalCursor = firstOfMonth(parseDayKey(dateParam));
    }

    refreshPage = () => renderNotesPage(false);
    focusSearch = () => {
      if (window.innerWidth <= 980 && !notes.topbar.classList.contains("search-open")) {
        notes.topbar.classList.add("search-open");
        notes.searchToggle.setAttribute("aria-expanded", "true");
      }
      window.setTimeout(() => notes.searchInput.focus({ preventScroll: true }), 40);
    };

    $$("[data-filter]").forEach((button) => {
      button.addEventListener("click", () => setFilter(button.dataset.filter));
    });

    notes.searchInput.addEventListener("input", onSearchInput);
    notes.searchClear.addEventListener("click", () => {
      clearSearch();
      notes.searchInput.focus({ preventScroll: true });
    });
    notes.searchToggle.addEventListener("click", toggleMobileSearch);

    notes.noteList.addEventListener("click", (event) => {
      const clearButton = event.target.closest("[data-clear-completed]");
      if (clearButton) {
        clearCompletedNotes();
        return;
      }

      const action = event.target.closest("[data-action]");
      if (!action) return;
      const row = action.closest(".note-row");
      if (!row) return;
      if (action.dataset.action === "complete") toggleCompleteNote(row.dataset.id);
    });

    notes.dateChip.addEventListener("click", () => {
      state.selectedDate = null;
      renderNotesPage(true);
    });

    notes.loadDemoBtn.addEventListener("click", () => {
      if (state.emptyAction === "demo") loadDemoNotes();
      else clearAllFilters();
    });

    $("#calPrev").addEventListener("click", () => {
      state.notesCalCursor = new Date(state.notesCalCursor.getFullYear(), state.notesCalCursor.getMonth() - 1, 1);
      renderMiniCalendar();
    });
    $("#calNext").addEventListener("click", () => {
      state.notesCalCursor = new Date(state.notesCalCursor.getFullYear(), state.notesCalCursor.getMonth() + 1, 1);
      renderMiniCalendar();
    });
    $("#calTodayBtn").addEventListener("click", () => {
      state.notesCalCursor = firstOfMonth(new Date());
      state.selectedDate = null;
      state.filter = "all";
      renderNotesPage(true);
    });
    notes.calGrid.addEventListener("click", (event) => {
      const day = event.target.closest(".cal-day");
      if (!day) return;
      selectCalendarDate(day.dataset.date);
    });

    document.addEventListener("click", (event) => {
      if (window.innerWidth <= 980
        && notes.topbar.classList.contains("search-open")
        && !notes.topbar.contains(event.target)) {
        closeMobileSearch();
      }
    });

    renderNotesPage(true);
  }

  function setFilter(filter) {
    if (!["all", "upcoming", "overdue", "completed"].includes(filter)) return;
    state.filter = filter;
    renderNotesPage(true);
    closeMobileSearch();

    if (window.innerWidth <= 980) {
      const timeline = document.getElementById("timeline");
      if (timeline && timeline.getBoundingClientRect().top > 120) {
        window.setTimeout(() => timeline.scrollIntoView({ behavior: "smooth", block: "start" }), 70);
      }
    }
  }

  function onSearchInput() {
    const input = document.getElementById("searchInput");
    state.query = input.value;
    $("#searchClear").hidden = !state.query;
    renderNotesPage(false);

    window.clearTimeout(state.searchScrollTimer);
    if (state.query.trim()) {
      state.searchScrollTimer = window.setTimeout(() => {
        const timeline = document.getElementById("timeline");
        if (timeline && timeline.getBoundingClientRect().top > 110) {
          timeline.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      }, 280);
    }
  }

  function clearSearch() {
    window.clearTimeout(state.searchScrollTimer);
    state.query = "";
    $("#searchInput").value = "";
    $("#searchClear").hidden = true;
    renderNotesPage(true);
  }

  function clearAllFilters() {
    window.clearTimeout(state.searchScrollTimer);
    state.query = "";
    state.selectedDate = null;
    state.filter = "all";
    $("#searchInput").value = "";
    $("#searchClear").hidden = true;
    renderNotesPage(true);
  }

  function toggleMobileSearch() {
    const topbar = $("#topbar");
    const searchToggle = $("#searchToggle");
    const searchInput = $("#searchInput");
    const open = !topbar.classList.contains("search-open");
    topbar.classList.toggle("search-open", open);
    searchToggle.setAttribute("aria-expanded", open ? "true" : "false");
    if (open) {
      window.setTimeout(() => searchInput.focus({ preventScroll: true }), 80);
    } else {
      searchInput.blur();
    }
  }

  function selectCalendarDate(key) {
    window.clearTimeout(state.searchScrollTimer);
    state.selectedDate = state.selectedDate === key ? null : key;
    state.filter = "all";
    state.query = "";
    $("#searchInput").value = "";
    $("#searchClear").hidden = true;
    renderNotesPage(true);

    if (state.selectedDate) {
      window.setTimeout(() => {
        const timeline = document.getElementById("timeline");
        if (timeline) timeline.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 80);
    }
  }

  function renderNotesPage(animate = true) {
    if (PAGE !== "notes") return;

    const now = new Date();
    const counts = getCounts(now);
    const filtered = getFilteredNotes(now);
    const groups = groupNotes(filtered, now);

    $$("[data-intro-upcoming]").forEach((node) => { node.textContent = pad(counts.upcoming); });
    $$("[data-intro-overdue]").forEach((node) => { node.textContent = pad(counts.overdue); });
    $$("[data-intro-completed]").forEach((node) => { node.textContent = pad(counts.completed); });

    $$("[data-count]").forEach((node) => {
      node.textContent = pad(counts[node.dataset.count] ?? 0);
    });
    $$("[data-filter]").forEach((button) => {
      const active = button.dataset.filter === state.filter;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", active ? "true" : "false");
    });

    const resultCount = $("#resultCount");
    if (resultCount) {
      resultCount.textContent = state.query.trim()
        ? `找到 ${filtered.length} 条`
        : `${filtered.length} 条记事`;
    }

    const noteList = $("#noteList");
    const emptyState = $("#emptyState");

    if (!filtered.length) {
      noteList.innerHTML = "";
      noteList.classList.remove("is-animating");
      renderNotesEmpty(counts, filtered.length);
    } else {
      emptyState.hidden = true;
      noteList.classList.toggle("is-animating", animate);
      noteList.innerHTML = groups.map((group, index) => {
        const rows = group.notes.map((note) => renderNoteRow(note, now)).join("");
        return `
          <section class="note-group" style="--g:${index}">
            <div class="group-head">
              <h3><span class="group-marker">${pad(index + 1)}</span>${group.name}<em>${group.en}</em></h3>
              <span class="group-count">${pad(group.notes.length)}</span>
              ${group.key === "completed"
                ? '<button class="group-action" type="button" data-clear-completed>清空已完成</button>'
                : ""}
            </div>
            ${rows}
          </section>
        `;
      }).join("");
    }

    const dateChip = $("#dateChip");
    const dateChipLabel = $("#dateChipLabel");
    if (state.selectedDate) {
      const date = parseDayKey(state.selectedDate);
      dateChip.hidden = false;
      dateChipLabel.textContent = `${date.getFullYear()}.${pad(date.getMonth() + 1)}.${pad(date.getDate())} ${WEEKDAYS_SHORT[date.getDay()]}`;
    } else {
      dateChip.hidden = true;
    }

    renderMiniCalendar();
    updateNavCounts();
  }

  function renderNotesEmpty(counts, filteredCount) {
    const total = state.notes.length;
    const query = state.query.trim();
    let action = null;
    let index = "—";
    let title = "没有找到记事。";
    let text = "换一个筛选条件，或写下一件新的事。";

    if (total === 0) {
      action = "demo";
      index = "00";
      title = "还没有记事。";
      text = "写下一件想做的事，给它一个确定的时间。";
    } else if (query) {
      action = "clear";
      title = `没有找到“${query.length > 18 ? query.slice(0, 18) + "…" : query}”。`;
      text = "试试更短的关键词，或者清除搜索与筛选。";
    } else if (state.selectedDate) {
      action = "clear";
      title = "这一天还没有记事。";
      text = "换一天看看，或者把这件事写在这一天。";
    } else if (state.filter === "upcoming") {
      action = "clear";
      title = "接下来没有安排。";
      text = "所有事情都已经完成或过期，给自己留一点空白。";
    } else if (state.filter === "overdue") {
      action = "clear";
      title = "没有已过期的记事。";
      text = "一切都在计划之内。";
    } else if (state.filter === "completed") {
      action = "clear";
      title = "还没有完成的记事。";
      text = "完成一件，再回来看看。";
    }

    const emptyState = $("#emptyState");
    emptyState.hidden = false;
    $("#emptyIndex").textContent = index;
    $("#emptyTitle").textContent = title;
    $("#emptyText").textContent = text;
    const demoButton = $("#loadDemoBtn");
    demoButton.hidden = !action;
    demoButton.textContent = action === "demo" ? "载入示例" : "清除筛选";
    state.emptyAction = action;
  }

  function getFilteredNotes(now) {
    const query = state.query.trim().toLowerCase();

    return state.notes.filter((note) => {
      const start = new Date(note.start);
      if (Number.isNaN(start.getTime())) return false;
      if (state.selectedDate && dayKey(start) !== state.selectedDate) return false;

      if (query) {
        const haystack = [
          note.title,
          note.body,
          `${start.getMonth() + 1}月${start.getDate()}日`,
          `${start.getFullYear()}年${start.getMonth() + 1}月${start.getDate()}日`,
          formatTime(start),
          WEEKDAYS_FULL[start.getDay()]
        ].join(" ").toLowerCase();
        if (!haystack.includes(query)) return false;
      }

      if (state.filter === "upcoming") return !note.completed && start.getTime() >= now.getTime();
      if (state.filter === "overdue") return !note.completed && start.getTime() < now.getTime();
      if (state.filter === "completed") return note.completed;
      return true;
    });
  }

  function groupNotes(list, now) {
    const upcoming = [];
    const overdue = [];
    const completed = [];

    list.forEach((note) => {
      if (note.completed) completed.push(note);
      else if (new Date(note.start).getTime() < now.getTime()) overdue.push(note);
      else upcoming.push(note);
    });

    upcoming.sort((a, b) => new Date(a.start) - new Date(b.start));
    overdue.sort((a, b) => new Date(b.start) - new Date(a.start));
    completed.sort((a, b) => {
      const aTime = new Date(a.completedAt || a.start).getTime();
      const bTime = new Date(b.completedAt || b.start).getTime();
      return bTime - aTime;
    });

    const groups = [];
    if (state.filter === "all" || state.filter === "overdue") {
      if (overdue.length) groups.push({ key: "overdue", name: "已过期", en: "OVERDUE", notes: overdue });
    }
    if (state.filter === "all" || state.filter === "upcoming") {
      if (upcoming.length) groups.push({ key: "upcoming", name: "即将发生", en: "UPCOMING", notes: upcoming });
    }
    if (state.filter === "all" || state.filter === "completed") {
      if (completed.length) groups.push({ key: "completed", name: "已完成", en: "DONE", notes: completed });
    }

    return groups;
  }

  function renderNoteRow(note, now) {
    const start = new Date(note.start);
    const done = note.completed;
    const overdue = !done && start.getTime() < now.getTime();
    const snoozeDate = isValidDate(note.alarm.snoozeUntil) ? new Date(note.alarm.snoozeUntil) : null;
    const snoozed = Boolean(snoozeDate && snoozeDate.getTime() > now.getTime() && !done);
    const editUrl = `editor.html?id=${encodeURIComponent(note.id)}`;
    const calendarUrl = `calendar.html?note=${encodeURIComponent(note.id)}`;

    const meta = [];
    if (done) {
      meta.push(`<span>${icon("check")}${note.completedAt ? "完成于 " + formatShortDate(new Date(note.completedAt)) : "已完成"}</span>`);
    } else if (snoozed) {
      meta.push(`<span class="meta-strong">${icon("clock")}闹铃延后至 ${formatTime(snoozeDate)}</span>`);
    } else {
      meta.push(`<span>${icon("bell")}${note.alarm.enabled ? offsetLabel(note.alarm.offset) + "闹铃" : "未设闹铃"}</span>`);
    }

    return `
      <article class="note-row${done ? " is-completed" : ""}" data-id="${escapeHTML(note.id)}">
        <div class="note-date" aria-hidden="true">
          <span class="note-day">${pad(start.getDate())}</span>
          <span class="note-month">${SHORT_MONTHS[start.getMonth()]}</span>
          <span class="note-weekday">${WEEKDAYS_SHORT[start.getDay()]}</span>
          <span class="note-time">${formatTime(start)}</span>
        </div>
        <div class="note-main">
          <span class="sr-only">执行时间：${escapeHTML(formatDateTimeLong(start))}。</span>
          <div class="note-heading">
            <a class="note-title" href="${editUrl}" title="编辑：${escapeHTML(note.title)}">${escapeHTML(note.title)}</a>
            ${overdue ? '<span class="note-flag">已过期</span>' : ""}
          </div>
          ${note.body ? `<p class="note-body">${escapeHTML(note.body)}</p>` : ""}
          <div class="note-meta">${meta.join("")}</div>
        </div>
        <div class="note-side">
          <span class="note-countdown${overdue ? " is-overdue" : ""}" data-countdown-id="${escapeHTML(note.id)}">${noteCountdown(note, now)}</span>
          <div class="note-actions">
            <button class="note-action complete-action${done ? " is-done" : ""}" type="button" data-action="complete" aria-label="${done ? "恢复为待办" : "标记为已完成"}" title="${done ? "恢复为待办" : "标记为已完成"}" aria-pressed="${done}">
              <span class="check-box">${done ? icon("check") : ""}</span>
            </button>
            <a class="note-action" href="${calendarUrl}" aria-label="添加到日历" title="添加到日历">${icon("calendar")}</a>
            <a class="note-action" href="${editUrl}" aria-label="编辑记事" title="编辑记事">${icon("edit")}</a>
          </div>
        </div>
      </article>
    `;
  }

  function renderMiniCalendar() {
    const cursor = state.notesCalCursor || firstOfMonth(new Date());
    state.notesCalCursor = cursor;

    const month = cursor.getMonth();
    const year = cursor.getFullYear();
    const calMonth = $("#calMonth");
    const calYear = $("#calYear");
    const calGrid = $("#calGrid");
    if (!calMonth || !calGrid) return;

    calMonth.textContent = SHORT_MONTHS[month];
    calYear.textContent = String(year);

    const counts = new Map();
    state.notes.forEach((note) => {
      const start = new Date(note.start);
      if (Number.isNaN(start.getTime())) return;
      const key = dayKey(start);
      counts.set(key, (counts.get(key) || 0) + 1);
    });

    const today = new Date();
    const first = new Date(year, month, 1);
    const offset = (first.getDay() + 6) % 7;
    const days = new Date(year, month + 1, 0).getDate();
    let html = "";

    for (let i = 0; i < offset; i += 1) html += '<span class="cal-blank" aria-hidden="true"></span>';

    for (let day = 1; day <= days; day += 1) {
      const date = new Date(year, month, day);
      const key = dayKey(date);
      const count = counts.get(key) || 0;
      const isToday = isSameDay(date, today);
      const selected = state.selectedDate === key;
      const classes = ["cal-day", isToday ? "is-today" : "", selected ? "is-selected" : "", count ? "has-notes" : ""]
        .filter(Boolean).join(" ");
      const label = `${year}年${month + 1}月${day}日${count ? `，${count} 条记事` : ""}${isToday ? "，今天" : ""}`;
      html += `<button class="${classes}" type="button" data-date="${key}" aria-label="${label}" aria-pressed="${selected}">${day}</button>`;
    }

    for (let i = offset + days; i < 42; i += 1) html += '<span class="cal-blank" aria-hidden="true"></span>';
    calGrid.innerHTML = html;
  }

  function loadDemoNotes() {
    const now = new Date();
    const demo = [
      {
        id: uid(),
        title: "和周舟确认首页改版方案",
        body: "带上三个版本的原型和上周的访谈记录，重点聊信息层级与加载状态。",
        start: toLocalInput(futureDay(now, 1, 10, 0)),
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
        completed: false,
        completedAt: null,
        alarm: { enabled: true, offset: 15, tone: "wood", fired: false, snoozeUntil: null }
      },
      {
        id: uid(),
        title: "给妈妈打电话",
        body: "问问她最近睡得怎么样，顺便说说这周回家吃饭。",
        start: toLocalInput(futureDay(now, 2, 19, 30)),
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
        completed: false,
        completedAt: null,
        alarm: { enabled: true, offset: 0, tone: "bell", fired: false, snoozeUntil: null }
      },
      {
        id: uid(),
        title: "整理这个月的阅读笔记",
        body: "把零散的摘录归档，挑出三句真正想记住的话。",
        start: toLocalInput(futureDay(now, 4, 21, 0)),
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
        completed: false,
        completedAt: null,
        alarm: { enabled: true, offset: 30, tone: "signal", fired: false, snoozeUntil: null }
      },
      {
        id: uid(),
        title: "清理桌面和下载文件夹",
        body: "把不再需要的安装包和临时截图删掉。",
        start: toLocalInput(futureDay(now, -1, 16, 0)),
        createdAt: new Date(now.getTime() - 2 * 86400000).toISOString(),
        updatedAt: new Date(now.getTime() - 2 * 3600000).toISOString(),
        completed: true,
        completedAt: new Date(now.getTime() - 2 * 3600000).toISOString(),
        alarm: { enabled: false, offset: 15, tone: "wood", fired: true, snoozeUntil: null }
      }
    ];

    state.notes = [...demo, ...state.notes];
    state.filter = "all";
    state.selectedDate = null;
    state.query = "";
    state.emptyAction = null;
    const input = $("#searchInput");
    if (input) input.value = "";
    const clear = $("#searchClear");
    if (clear) clear.hidden = true;
    saveNotes();
    renderNotesPage(true);
    showToast("已载入 4 条示例记事，可直接编辑或删除。", 4000);
  }

  function clearCompletedNotes() {
    const count = state.notes.filter((note) => note.completed).length;
    if (!count) return;

    openConfirm("清空已完成记事？", `将删除 ${count} 条已完成的记事，此操作无法撤销。`, "清空", () => {
      state.notes = state.notes.filter((note) => !note.completed);
      saveNotes();
      updateNavCounts();
      renderNotesPage(true);
      showToast(`已清空 ${count} 条已完成记事。`);
    });
  }

  /* =========================================================
     Calendar page
     ========================================================= */

  function initCalendar() {
    const cal = {
      grid: $("#bigCalGrid"),
      month: $("#bigCalMonth"),
      year: $("#bigCalYear"),
      agendaDate: $("#agendaDate"),
      agendaList: $("#agendaList"),
      agendaEmpty: $("#agendaEmpty"),
      agendaNewBtn: $("#agendaNewBtn"),
      newOnDate: $("#newOnDate"),
      exportPanel: $("#exportPanel"),
      exportTitle: $("#exportTitle"),
      exportDate: $("#exportDate"),
      exportAlarm: $("#exportAlarm"),
      downloadIcs: $("#downloadIcs"),
      googleCal: $("#googleCal"),
      outlookCal: $("#outlookCal"),
      openNativeCal: $("#openNativeCal"),
      exportClose: $("#exportClose"),
      downloadDialog: $("#downloadDialog"),
      downloadClose: $("#downloadClose")
    };

    const now = new Date();
    const params = new URLSearchParams(window.location.search);
    const noteParam = params.get("note");
    const dateParam = params.get("date");
    const noteFromUrl = noteParam ? state.notes.find((note) => note.id === noteParam) : null;

    const calendarState = {
      cursor: firstOfMonth(now),
      selectedDate: dayKey(now),
      exportId: null
    };

    if (noteFromUrl) {
      const start = new Date(noteFromUrl.start);
      calendarState.selectedDate = dayKey(start);
      calendarState.cursor = firstOfMonth(start);
      calendarState.exportId = noteFromUrl.id;
    } else if (dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
      calendarState.selectedDate = dateParam;
      calendarState.cursor = firstOfMonth(parseDayKey(dateParam));
    }

    refreshPage = () => renderCalendarPage(cal, calendarState);

    $("#bigCalPrev").addEventListener("click", () => {
      calendarState.cursor = new Date(calendarState.cursor.getFullYear(), calendarState.cursor.getMonth() - 1, 1);
      if (calendarState.selectedDate && !isDateInMonth(calendarState.selectedDate, calendarState.cursor)) {
        calendarState.selectedDate = null;
        calendarState.exportId = null;
      }
      renderCalendarPage(cal, calendarState);
    });

    $("#bigCalNext").addEventListener("click", () => {
      calendarState.cursor = new Date(calendarState.cursor.getFullYear(), calendarState.cursor.getMonth() + 1, 1);
      if (calendarState.selectedDate && !isDateInMonth(calendarState.selectedDate, calendarState.cursor)) {
        calendarState.selectedDate = null;
        calendarState.exportId = null;
      }
      renderCalendarPage(cal, calendarState);
    });

    $("#bigCalToday").addEventListener("click", () => {
      const today = new Date();
      calendarState.cursor = firstOfMonth(today);
      calendarState.selectedDate = dayKey(today);
      calendarState.exportId = null;
      renderCalendarPage(cal, calendarState);
    });

    cal.grid.addEventListener("click", (event) => {
      const day = event.target.closest(".month-day[data-date]");
      if (!day) return;
      calendarState.selectedDate = day.dataset.date;
      calendarState.exportId = null;
      renderCalendarPage(cal, calendarState);
      if (window.innerWidth <= 980) {
        window.setTimeout(() => {
          const panel = $(".agenda-panel");
          if (panel) panel.scrollIntoView({ behavior: "smooth", block: "start" });
        }, 80);
      }
    });

    cal.agendaList.addEventListener("click", (event) => {
      const complete = event.target.closest("[data-agenda-complete]");
      if (complete) {
        const item = complete.closest(".agenda-item");
        if (item) toggleCompleteNote(item.dataset.id);
        return;
      }
      const exportBtn = event.target.closest("[data-agenda-export]");
      if (exportBtn) {
        const item = exportBtn.closest(".agenda-item");
        if (!item) return;
        calendarState.exportId = item.dataset.id;
        renderCalendarPage(cal, calendarState);
        window.setTimeout(() => {
          if (cal.exportPanel && !cal.exportPanel.hidden) {
            cal.exportPanel.scrollIntoView({ behavior: "smooth", block: "nearest" });
          }
        }, 60);
      }
    });

    cal.exportClose.addEventListener("click", () => {
      calendarState.exportId = null;
      renderCalendarPage(cal, calendarState);
    });

    if (cal.downloadClose) {
      cal.downloadClose.addEventListener("click", () => {
        if (cal.downloadDialog) cal.downloadDialog.close();
      });
    }

    cal.downloadIcs.addEventListener("click", () => {
      const note = state.notes.find((item) => item.id === calendarState.exportId);
      if (note) downloadCalendarFile(note);
    });

    cal.openNativeCal.addEventListener("click", () => {
      const note = state.notes.find((item) => item.id === calendarState.exportId);
      if (note) openNativeCalendar(note);
    });

    renderCalendarPage(cal, calendarState);

    if ((noteFromUrl || dateParam) && window.innerWidth <= 980) {
      window.setTimeout(() => {
        const panel = $(".agenda-panel");
        if (panel) panel.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 220);
    }
  }

  function renderCalendarPage(cal, calendarState) {
    const cursor = calendarState.cursor;
    const year = cursor.getFullYear();
    const month = cursor.getMonth();
    const today = new Date();

    cal.month.textContent = SHORT_MONTHS[month];
    cal.year.textContent = String(year);

    const notesByDay = new Map();
    state.notes.forEach((note) => {
      const start = new Date(note.start);
      if (Number.isNaN(start.getTime())) return;
      const key = dayKey(start);
      if (!notesByDay.has(key)) notesByDay.set(key, []);
      notesByDay.get(key).push(note);
    });

    notesByDay.forEach((list) => list.sort((a, b) => new Date(a.start) - new Date(b.start)));

    const first = new Date(year, month, 1);
    const offset = (first.getDay() + 6) % 7;
    const days = new Date(year, month + 1, 0).getDate();
    let html = "";

    for (let i = 0; i < offset; i += 1) html += '<span class="month-day is-blank" aria-hidden="true"></span>';

    for (let day = 1; day <= days; day += 1) {
      const date = new Date(year, month, day);
      const key = dayKey(date);
      const events = notesByDay.get(key) || [];
      const isToday = isSameDay(date, today);
      const selected = calendarState.selectedDate === key;
      const classes = ["month-day", isToday ? "is-today" : "", selected ? "is-selected" : "", events.length ? "has-events" : ""]
        .filter(Boolean).join(" ");
      const labels = events.slice(0, 2).map((note) => `<span class="month-day-event${note.completed ? " is-done" : ""}">${escapeHTML(note.title)}</span>`).join("");
      const dots = events.slice(0, 3).map(() => "<i></i>").join("");
      const aria = `${year}年${month + 1}月${day}日${events.length ? `，${events.length} 条记事` : ""}${isToday ? "，今天" : ""}`;

      html += `
        <button class="${classes}" type="button" data-date="${key}" aria-label="${aria}" aria-pressed="${selected}">
          <span class="month-day-number">${day}</span>
          <span class="month-day-events">${labels}</span>
          <span class="month-day-dots" aria-hidden="true">${dots}</span>
        </button>
      `;
    }

    for (let i = offset + days; i < Math.max(35, Math.ceil((offset + days) / 7) * 7); i += 1) {
      html += '<span class="month-day is-blank" aria-hidden="true"></span>';
    }
    cal.grid.innerHTML = html;

    const monthCount = state.notes.filter((note) => {
      const start = new Date(note.start);
      return !Number.isNaN(start.getTime()) && start.getFullYear() === year && start.getMonth() === month;
    }).length;
    $$("[data-cal-month-count]").forEach((node) => { node.textContent = pad(monthCount); });

    renderAgenda(cal, calendarState);
    renderExportPanel(cal, calendarState);
    updateNavCounts();
  }

  function renderAgenda(cal, calendarState) {
    const selected = calendarState.selectedDate;
    const agendaNew = $("#agendaNewBtn");
    const newOnDate = $("#newOnDate");
    const dateForNew = selected || dayKey(new Date());
    if (agendaNew) agendaNew.href = `editor.html?date=${encodeURIComponent(dateForNew)}`;
    if (newOnDate) newOnDate.href = `editor.html?date=${encodeURIComponent(dateForNew)}`;

    if (!selected) {
      cal.agendaDate.textContent = "选择日期";
      cal.agendaList.innerHTML = "";
      cal.agendaEmpty.hidden = false;
      cal.agendaEmpty.querySelector("p").textContent = "从左侧月历选择一个日期。";
      return;
    }

    const date = parseDayKey(selected);
    cal.agendaDate.textContent = `${date.getMonth() + 1}月${date.getDate()}日 · ${WEEKDAYS_SHORT[date.getDay()]}`;

    const notes = state.notes
      .filter((note) => dayKey(new Date(note.start)) === selected)
      .sort((a, b) => new Date(a.start) - new Date(b.start));

    if (!notes.length) {
      cal.agendaList.innerHTML = "";
      cal.agendaEmpty.hidden = false;
      cal.agendaEmpty.querySelector("p").textContent = "这一天还没有安排。";
      return;
    }

    cal.agendaEmpty.hidden = true;
    cal.agendaList.innerHTML = notes.map((note) => {
      const start = new Date(note.start);
      const overdue = !note.completed && start.getTime() < Date.now();
      const status = note.completed ? "已完成" : overdue ? "已过期" : "待发生";
      return `
        <article class="agenda-item${note.completed ? " is-completed" : ""}" data-id="${escapeHTML(note.id)}">
          <time class="agenda-time" datetime="${escapeHTML(note.start)}">${formatTime(start)}</time>
          <div class="agenda-copy">
            <a class="agenda-title" href="editor.html?id=${encodeURIComponent(note.id)}">${escapeHTML(note.title)}</a>
            <p class="agenda-meta">${status}${note.alarm.enabled ? " · " + offsetLabel(note.alarm.offset) + "闹铃" : ""}</p>
          </div>
          <div class="agenda-actions">
            <button class="note-action complete-action${note.completed ? " is-done" : ""}" type="button" data-agenda-complete aria-label="${note.completed ? "恢复为待办" : "标记为已完成"}" title="${note.completed ? "恢复为待办" : "标记为已完成"}">
              <span class="check-box">${note.completed ? icon("check") : ""}</span>
            </button>
            <button class="note-action" type="button" data-agenda-export aria-label="添加到日历" title="添加到日历">${icon("calendar")}</button>
          </div>
        </article>
      `;
    }).join("");
  }

  function renderExportPanel(cal, calendarState) {
    const note = state.notes.find((item) => item.id === calendarState.exportId);
    if (!note) {
      cal.exportPanel.hidden = true;
      return;
    }

    cal.exportPanel.hidden = false;
    cal.exportTitle.textContent = note.title;
    cal.exportDate.textContent = formatDateTimeLong(new Date(note.start));
    cal.exportAlarm.textContent = note.alarm.enabled
      ? `${offsetLabel(note.alarm.offset)} · 含系统提醒`
      : "未启用闹铃提醒";

    const links = buildCalendarLinks(note);
    cal.googleCal.href = links.google;
    cal.outlookCal.href = links.outlook;
    cal.openNativeCal.hidden = !isMobileDevice();
  }

  /* =========================================================
     Editor page
     ========================================================= */

  function initEditor() {
    const form = $("#noteForm");
    const titleInput = $("#noteTitle");
    const bodyInput = $("#noteBody");
    const startInput = $("#noteStart");
    const titleField = $("#titleField");
    const startField = $("#startField");
    const alarmToggle = $("#alarmToggle");
    const alarmPanel = $("#alarmPanel");
    const alarmOffset = $("#alarmOffset");
    const alarmTone = $("#alarmTone");
    const previewTone = $("#previewTone");
    const bodyCount = $("#bodyCount");
    const deleteButton = $("#deleteNote");
    const saveButton = $("#saveNote");

    const params = new URLSearchParams(window.location.search);
    const id = params.get("id");
    const dateParam = params.get("date");
    const existing = id ? state.notes.find((note) => note.id === id) : null;

    state.editingId = existing ? existing.id : null;

    const initialStart = existing
      ? existing.start
      : toLocalInput(defaultStartDate(dateParam));

    titleInput.value = existing ? existing.title : "";
    bodyInput.value = existing ? existing.body : "";
    startInput.value = initialStart;
    bodyCount.textContent = `${bodyInput.value.length} / 1200`;

    const offset = existing ? existing.alarm.offset : state.prefs.lastOffset;
    const tone = existing ? existing.alarm.tone : state.prefs.lastTone;
    alarmOffset.value = String(offset);
    alarmTone.value = tone;
    setAlarmEnabled(existing ? existing.alarm.enabled : true, alarmPanel, alarmToggle, alarmOffset, alarmTone, previewTone);

    deleteButton.hidden = !existing;
    const pageCrumb = $("#pageCrumb");
    if (pageCrumb) pageCrumb.textContent = existing ? "编辑" : "新建";
    $("#editorKicker").textContent = existing ? "EDIT ENTRY / 编辑" : "NEW ENTRY / 新记事";
    $("#editorPageTitle").textContent = existing ? "编辑记事" : "写下一件事";
    $("#editorPageSub").textContent = existing
      ? "修改内容或时间后会重新安排提醒。"
      : "给它一个明确的时间。保存后，到日历页可以导入手机系统提醒。";
    saveButton.textContent = existing ? "保存修改" : "保存记事";
    document.title = existing ? "编辑记事 · NOTA" : "新建记事 · NOTA";

    titleInput.addEventListener("input", () => clearFieldError(titleField, titleInput));
    startInput.addEventListener("input", () => clearFieldError(startField, startInput));
    startInput.addEventListener("change", () => clearFieldError(startField, startInput));
    bodyInput.addEventListener("input", () => { bodyCount.textContent = `${bodyInput.value.length} / 1200`; });
    alarmToggle.addEventListener("click", () => {
      setAlarmEnabled(alarmToggle.getAttribute("aria-checked") !== "true", alarmPanel, alarmToggle, alarmOffset, alarmTone, previewTone);
    });
    previewTone.addEventListener("click", () => {
      if (alarmToggle.getAttribute("aria-checked") !== "true") return;
      const ctx = ensureAudio();
      if (!ctx) {
        showToast("当前浏览器不支持铃声播放。");
        return;
      }
      playTone(alarmTone.value);
    });

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (!validateEditor(titleField, startField, titleInput, startInput)) return;

      const current = state.editingId ? state.notes.find((note) => note.id === state.editingId) : null;
      const startDate = new Date(startInput.value);
      const enabled = alarmToggle.getAttribute("aria-checked") === "true";
      const numericOffset = Number(alarmOffset.value);
      const safeOffset = Number.isFinite(numericOffset) ? Math.max(0, Math.min(10080, numericOffset)) : 15;
      const safeTone = TONES.includes(alarmTone.value) ? alarmTone.value : "wood";
      const now = new Date();
      const completed = Boolean(current && current.completed);
      const alarmAt = startDate.getTime() - safeOffset * 60000;

      const note = {
        id: current ? current.id : uid(),
        title: titleInput.value.trim(),
        body: bodyInput.value.trim(),
        start: toLocalInput(startDate),
        createdAt: current ? current.createdAt : now.toISOString(),
        updatedAt: now.toISOString(),
        completed,
        completedAt: completed && current ? current.completedAt : null,
        alarm: {
          enabled,
          offset: safeOffset,
          tone: safeTone,
          fired: !enabled || completed || alarmAt <= now.getTime(),
          snoozeUntil: null
        }
      };

      if (current) state.notes = state.notes.map((item) => (item.id === current.id ? note : item));
      else state.notes.unshift(note);

      state.prefs.lastOffset = safeOffset;
      state.prefs.lastTone = safeTone;
      savePrefs();
      if (!saveNotes()) return;

      setFlash(current ? "修改已保存。" : "记事已保存。");
      window.location.href = "notes.html";
    });

    deleteButton.addEventListener("click", () => {
      if (!state.editingId) return;
      const note = state.notes.find((item) => item.id === state.editingId);
      if (!note) return;
      openConfirm("删除这条记事？", `“${note.title}”将从本机移除，此操作无法撤销。`, "删除", () => {
        state.notes = state.notes.filter((item) => item.id !== note.id);
        saveNotes();
        setFlash("记事已删除。");
        window.location.href = "notes.html";
      });
    });

    form.addEventListener("keydown", (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
        event.preventDefault();
        form.requestSubmit();
      }
    });

    window.setTimeout(() => {
      if (window.matchMedia("(pointer: fine)").matches || !existing) {
        titleInput.focus({ preventScroll: true });
      }
    }, 120);
  }

  function setAlarmEnabled(enabled, panel, toggle, offset, tone, preview) {
    const on = Boolean(enabled);
    toggle.setAttribute("aria-checked", on ? "true" : "false");
    panel.classList.toggle("is-on", on);
    offset.disabled = !on;
    tone.disabled = !on;
    preview.disabled = !on;
  }

  function validateEditor(titleField, startField, titleInput, startInput) {
    let valid = true;
    let firstInvalid = null;

    clearFieldError(titleField, titleInput);
    clearFieldError(startField, startInput);

    if (!titleInput.value.trim()) {
      setFieldError(titleField, titleInput);
      firstInvalid = titleInput;
      valid = false;
    }

    const start = startInput.value ? new Date(startInput.value) : null;
    if (!start || Number.isNaN(start.getTime())) {
      setFieldError(startField, startInput);
      if (!firstInvalid) firstInvalid = startInput;
      valid = false;
    }

    if (!valid && firstInvalid) firstInvalid.focus();
    return valid;
  }

  function setFieldError(field, input) {
    field.classList.add("has-error");
    input.setAttribute("aria-invalid", "true");
  }

  function clearFieldError(field, input) {
    field.classList.remove("has-error");
    input.removeAttribute("aria-invalid");
  }

  function defaultStartDate(dateParam) {
    const now = new Date();
    if (dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
      const date = parseDayKey(dateParam);
      if (isSameDay(date, now)) return nextSlot(now);
      date.setHours(9, 0, 0, 0);
      return date;
    }
    return nextSlot(now);
  }

  function nextSlot(now) {
    const date = new Date(now.getTime() + 60 * 60 * 1000);
    date.setSeconds(0, 0);
    date.setMinutes(Math.ceil(date.getMinutes() / 15) * 15);
    return date;
  }

  /* =========================================================
     Note actions shared by notes and calendar
     ========================================================= */

  function toggleCompleteNote(id) {
    const note = state.notes.find((item) => item.id === id);
    if (!note) return;

    const now = new Date();
    note.completed = !note.completed;
    note.completedAt = note.completed ? now.toISOString() : null;
    note.updatedAt = now.toISOString();
    note.alarm.snoozeUntil = null;

    if (note.completed) {
      note.alarm.fired = true;
    } else {
      const at = alarmTimestamp(note);
      note.alarm.fired = !Number.isFinite(at) || at <= now.getTime();
    }

    saveNotes();
    updateNavCounts();
    refreshPage();
    showToast(note.completed ? "已标记为完成。" : "已恢复为待办。");
  }

  /* =========================================================
     Calendar export
     ========================================================= */

  function buildCalendarLinks(note) {
    const start = new Date(note.start);
    const end = new Date(start.getTime() + 30 * 60000);
    const details = [note.body, "来自 NOTA 个人记事。"].filter(Boolean).join("\n\n");

    const googleParams = new URLSearchParams({
      action: "TEMPLATE",
      text: note.title,
      dates: `${icsDate(start)}/${icsDate(end)}`,
      details,
      ctz: Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Shanghai"
    });

    const outlookParams = new URLSearchParams({
      path: "/calendar/action/compose",
      rru: "addevent",
      subject: note.title,
      startdt: start.toISOString(),
      enddt: end.toISOString(),
      body: details,
      allday: "false"
    });

    return {
      google: `https://calendar.google.com/calendar/render?${googleParams.toString()}`,
      outlook: `https://outlook.live.com/calendar/0/deeplink/compose?${outlookParams.toString()}`
    };
  }

  function downloadCalendarFile(note) {
    const ics = buildICS(note);
    const filename = `nota-${note.start.slice(0, 10).replace(/-/g, "")}-${note.id.slice(0, 8)}.ics`;
    downloadBlob(ics, filename, "text/calendar;charset=utf-8");
    showDownloadDialog(filename);
  }

  function showDownloadDialog(filename) {
    const dialog = $("#downloadDialog");
    const filenameEl = $("#downloadFilename");
    const fallback = `日历文件已下载：\n${filename}\n\n请打开手机的「文件 / 下载」文件夹，点这个 .ics 文件，选择「日历」导入。`;
    if (!dialog || typeof dialog.showModal !== "function") {
      window.alert(fallback);
      return;
    }
    if (filenameEl) filenameEl.textContent = filename;
    if (dialog.open) dialog.close();
    try {
      dialog.showModal();
    } catch {
      window.alert(fallback);
    }
  }

  function buildICS(note) {
    const start = new Date(note.start);
    const end = new Date(start.getTime() + 30 * 60000);
    const stamp = new Date();
    const description = note.body || "来自 NOTA 个人记事。";
    const lines = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//NOTA//Personal Notes//CN",
      "CALSCALE:GREGORIAN",
      "METHOD:PUBLISH",
      "X-WR-CALNAME:NOTA 记事",
      "BEGIN:VEVENT",
      `UID:nota-${note.id}@local`,
      `DTSTAMP:${icsDate(stamp)}`,
      `DTSTART:${icsDate(start)}`,
      `DTEND:${icsDate(end)}`,
      `SUMMARY:${escapeICS(note.title)}`,
      `DESCRIPTION:${escapeICS(description)}`,
      "STATUS:CONFIRMED",
      "TRANSP:OPAQUE"
    ];

    if (note.alarm.enabled) {
      lines.push(
        "BEGIN:VALARM",
        "ACTION:DISPLAY",
        `DESCRIPTION:${escapeICS("提醒：" + note.title)}`,
        `TRIGGER:${icsTrigger(note.alarm.offset)}`,
        "END:VALARM"
      );
    }

    lines.push("END:VEVENT", "END:VCALENDAR");
    return `${lines.map(foldICSLine).join("\r\n")}\r\n`;
  }

  function icsTrigger(minutes) {
    if (!minutes) return "PT0M";
    if (minutes % 1440 === 0) return `-P${minutes / 1440}D`;
    if (minutes % 60 === 0) return `-PT${minutes / 60}H`;
    return `-PT${minutes}M`;
  }

  function icsDate(date) {
    return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  }

  function escapeICS(value) {
    return String(value)
      .replace(/\\/g, "\\\\")
      .replace(/\r?\n/g, "\\n")
      .replace(/,/g, "\\,")
      .replace(/;/g, "\\;");
  }

  function foldICSLine(line) {
    const encoder = new TextEncoder();
    if (encoder.encode(line).length <= 75) return line;

    let output = "";
    let current = "";
    let bytes = 0;

    for (const character of line) {
      const length = encoder.encode(character).length;
      if (bytes + length > 75) {
        output += `${current}\r\n `;
        current = character;
        bytes = 1 + length;
      } else {
        current += character;
        bytes += length;
      }
    }

    return output + current;
  }

  function downloadBlob(content, filename, type) {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.rel = "noopener";
    anchor.style.display = "none";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  function openNativeCalendar(note) {
    const start = new Date(note.start);
    if (isIOS()) {
      const appleEpoch = Date.UTC(2001, 0, 1);
      const seconds = Math.floor((start.getTime() - appleEpoch) / 1000);
      window.location.href = `calshow:${seconds}`;
      return;
    }
    if (isAndroid()) {
      window.location.href = `content://com.android.calendar/time/${start.getTime()}`;
      return;
    }
    showToast("请在手机上使用此功能。桌面端可选择 Google 日历或下载 .ics 文件。");
  }

  function isMobileDevice() {
    const ua = navigator.userAgent || "";
    return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua)
      || (navigator.maxTouchPoints > 1 && /Macintosh/i.test(ua));
  }

  function isIOS() {
    const ua = navigator.userAgent || "";
    return /iPhone|iPad|iPod/i.test(ua)
      || (navigator.maxTouchPoints > 1 && /Macintosh/i.test(ua));
  }

  function isAndroid() {
    return /Android/i.test(navigator.userAgent || "");
  }

  /* =========================================================
     Alarms & audio
     ========================================================= */

  function bindAlarmEvents() {
    common.snoozeBtn.addEventListener("click", snoozeAlarm);
    common.alarmDoneBtn.addEventListener("click", completeFromAlarm);
    common.alarmDismiss.addEventListener("click", closeAlarm);
    common.alarmOverlay.addEventListener("cancel", (event) => {
      event.preventDefault();
      closeAlarm();
    });
    common.alarmOverlay.addEventListener("close", () => {
      if (state.currentAlarmId) {
        stopRinging();
        state.currentAlarmId = null;
        document.title = BASE_TITLE;
      }
      syncBodyLock();
    });
    common.alarmOverlay.addEventListener("keydown", (event) => {
      if (event.key !== "Tab") return;
      const focusable = $$("button:not(:disabled)", common.alarmOverlay);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    });
  }

  function alarmTimestamp(note) {
    if (note.alarm.snoozeUntil) {
      const snooze = new Date(note.alarm.snoozeUntil).getTime();
      if (Number.isFinite(snooze)) return snooze;
    }
    const start = new Date(note.start).getTime();
    if (!Number.isFinite(start)) return NaN;
    return start - note.alarm.offset * 60000;
  }

  function checkAlarms() {
    if (state.currentAlarmId || common.alarmOverlay.open) return;

    const now = Date.now();
    let due = null;

    for (const note of state.notes) {
      if (!note.alarm.enabled || note.completed || note.alarm.fired) continue;
      const at = alarmTimestamp(note);
      if (!Number.isFinite(at)) continue;
      if (at <= now && now - at <= ALARM_GRACE) {
        note.alarm.fired = true;
        note.updatedAt = new Date().toISOString();
        due = note;
        break;
      }
    }

    if (due) {
      saveNotes(false);
      showAlarm(due);
    }
  }

  function showAlarm(note) {
    const start = new Date(note.start);
    state.lastFocused = document.activeElement;
    state.currentAlarmId = note.id;
    window.clearTimeout(state.alarmHideTimer);

    common.alarmTime.textContent = formatTime(start);
    common.alarmTitle.textContent = note.title;
    const isSnoozed = Boolean(note.alarm.snoozeUntil);
    common.alarmDate.textContent = `${formatDateTimeLong(start)} · ${isSnoozed ? "稍后提醒" : offsetLabel(note.alarm.offset)}`;
    common.alarmOverlay.showModal();
    common.alarmOverlay.classList.remove("is-visible");
    void common.alarmOverlay.offsetWidth;
    common.alarmOverlay.classList.add("is-visible");

    state.mutedTitle = document.title;
    document.title = `● 闹铃 / ${note.title}`;
    syncBodyLock();
    startRinging(note.alarm.tone);
    showSystemNotification(note);

    window.setTimeout(() => {
      if (state.currentAlarmId === note.id) common.snoozeBtn.focus({ preventScroll: true });
    }, 120);
  }

  function closeAlarm() {
    if (!state.currentAlarmId) return;

    stopRinging();
    state.currentAlarmId = null;
    common.alarmOverlay.classList.remove("is-visible");
    document.title = state.mutedTitle || BASE_TITLE;

    window.clearTimeout(state.alarmHideTimer);
    state.alarmHideTimer = window.setTimeout(() => {
      if (!state.currentAlarmId && common.alarmOverlay.open) common.alarmOverlay.close();
      if (state.lastFocused && typeof state.lastFocused.focus === "function") {
        try {
          state.lastFocused.focus({ preventScroll: true });
        } catch (error) {}
      }
      syncBodyLock();
    }, 340);

    syncBodyLock();
  }

  function snoozeAlarm() {
    const note = state.notes.find((item) => item.id === state.currentAlarmId);
    if (!note) {
      closeAlarm();
      return;
    }

    note.alarm.snoozeUntil = new Date(Date.now() + 5 * 60000).toISOString();
    note.alarm.fired = false;
    note.updatedAt = new Date().toISOString();
    saveNotes();
    updateNavCounts();
    refreshPage();
    closeAlarm();
    showToast("闹铃已延后 5 分钟。");
  }

  function completeFromAlarm() {
    const note = state.notes.find((item) => item.id === state.currentAlarmId);
    if (!note) {
      closeAlarm();
      return;
    }

    note.completed = true;
    note.completedAt = new Date().toISOString();
    note.updatedAt = new Date().toISOString();
    note.alarm.fired = true;
    note.alarm.snoozeUntil = null;
    saveNotes();
    updateNavCounts();
    refreshPage();
    closeAlarm();
    showToast("已标记为完成。");
  }

  function startRinging(tone) {
    stopRinging();
    playTone(tone);
    state.ringTimer = window.setInterval(() => playTone(tone), 2400);
  }

  function stopRinging() {
    if (state.ringTimer) {
      window.clearInterval(state.ringTimer);
      state.ringTimer = null;
    }
  }

  function ensureAudio() {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return null;
    if (!state.audioCtx) {
      try {
        state.audioCtx = new AudioContextClass();
      } catch (error) {
        return null;
      }
    }
    if (state.audioCtx.state === "suspended") state.audioCtx.resume().catch(() => {});
    return state.audioCtx;
  }

  function playTone(tone) {
    const ctx = ensureAudio();
    if (!ctx) return;

    try {
      const base = ctx.currentTime + 0.02;
      if (tone === "signal") {
        toneNote(ctx, { frequency: 880, start: base, duration: 0.14, volume: 0.11 });
        toneNote(ctx, { frequency: 660, start: base + 0.2, duration: 0.16, volume: 0.1 });
        toneNote(ctx, { frequency: 880, start: base + 0.43, duration: 0.14, volume: 0.1 });
        return;
      }
      if (tone === "bell") {
        toneNote(ctx, { frequency: 523.25, start: base, duration: 1.3, volume: 0.12 });
        toneNote(ctx, { frequency: 1046.5, start: base, duration: 0.9, volume: 0.045 });
        toneNote(ctx, { frequency: 659.25, start: base + 0.5, duration: 1.2, volume: 0.08 });
        return;
      }
      toneNote(ctx, { frequency: 190, endFrequency: 92, start: base, duration: 0.2, type: "triangle", volume: 0.2 });
      toneNote(ctx, { frequency: 1380, endFrequency: 720, start: base, duration: 0.035, volume: 0.035 });
      toneNote(ctx, { frequency: 148, endFrequency: 82, start: base + 0.22, duration: 0.28, volume: 0.14 });
    } catch (error) {}
  }

  function toneNote(ctx, options) {
    const { frequency, endFrequency, start, duration, type = "sine", volume = 0.1 } = options;
    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();
    const end = start + duration;

    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, start);
    if (endFrequency) oscillator.frequency.exponentialRampToValueAtTime(Math.max(1, endFrequency), end);

    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, end);

    oscillator.connect(gain);
    gain.connect(ctx.destination);
    oscillator.start(start);
    oscillator.stop(end + 0.05);
  }

  function unlockAudio() {
    const ctx = ensureAudio();
    if (ctx && ctx.state === "suspended") ctx.resume().catch(() => {});
  }

  /* =========================================================
     Helpers
     ========================================================= */

  function getCounts(now = new Date()) {
    const counts = { all: state.notes.length, upcoming: 0, overdue: 0, completed: 0 };
    state.notes.forEach((note) => {
      if (note.completed) counts.completed += 1;
      else if (new Date(note.start).getTime() >= now.getTime()) counts.upcoming += 1;
      else counts.overdue += 1;
    });
    return counts;
  }

  function noteCountdown(note, now) {
    if (note.completed) {
      return note.completedAt ? `完成于 ${formatShortDate(new Date(note.completedAt))}` : "已完成";
    }
    const start = new Date(note.start);
    return start.getTime() <= now.getTime() ? relativePast(start, now) : relativeFuture(start, now);
  }

  function relativeFuture(start, now) {
    const diff = start.getTime() - now.getTime();
    if (diff <= 0) return "即将开始";
    if (diff < 60000) return "即将开始";
    if (diff < 3600000) return `还有 ${Math.ceil(diff / 60000)} 分钟`;
    if (diff < 86400000) return `还有 ${Math.ceil(diff / 3600000)} 小时`;
    if (diff < 7 * 86400000) return `还有 ${Math.ceil(diff / 86400000)} 天`;
    return `${start.getMonth() + 1}月${start.getDate()}日`;
  }

  function relativePast(start, now) {
    const diff = now.getTime() - start.getTime();
    if (diff < 60000) return "刚刚到期";
    if (diff < 3600000) return `已过期 ${Math.floor(diff / 60000)} 分钟`;
    if (diff < 86400000) return `已过期 ${Math.floor(diff / 3600000)} 小时`;
    if (diff < 30 * 86400000) return `已过期 ${Math.floor(diff / 86400000)} 天`;
    return "已过期";
  }

  function offsetLabel(offset) {
    if (!offset) return "准时";
    if (offset === 1440) return "提前 1 天";
    if (offset === 60) return "提前 1 小时";
    if (offset % 60 === 0) return `提前 ${offset / 60} 小时`;
    return `提前 ${offset} 分钟`;
  }

  function formatTime(date) {
    return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  function formatShortDate(date) {
    return `${pad(date.getMonth() + 1)}.${pad(date.getDate())}`;
  }

  function formatDateTimeLong(date) {
    return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 ${WEEKDAYS_FULL[date.getDay()]} · ${formatTime(date)}`;
  }

  function firstOfMonth(date) {
    return new Date(date.getFullYear(), date.getMonth(), 1);
  }

  function isSameDay(a, b) {
    return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  }

  function isDateInMonth(key, cursor) {
    const date = parseDayKey(key);
    return date.getFullYear() === cursor.getFullYear() && date.getMonth() === cursor.getMonth();
  }

  function dayKey(date) {
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }

  function parseDayKey(key) {
    const [year, month, day] = key.split("-").map(Number);
    return new Date(year, month - 1, day);
  }

  function toLocalInput(date) {
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  function futureDay(now, offsetDays, hour, minute) {
    const date = new Date(now);
    date.setDate(date.getDate() + offsetDays);
    date.setHours(hour, minute, 0, 0);
    return date;
  }

  function pad(value) {
    return String(value).padStart(2, "0");
  }

  function validIso(value) {
    if (!value) return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }

  function isValidDate(value) {
    if (!value) return false;
    return !Number.isNaN(new Date(value).getTime());
  }

  function uid() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return window.crypto.randomUUID();
    }
    return `n-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }

  function icon(name) {
    return `<svg class="icon" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
  }

  function escapeHTML(value) {
    return String(value).replace(/[&<>"']/g, (character) => {
      const map = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
      return map[character];
    });
  }

  function isTypingTarget(target) {
    if (!target) return false;
    const tag = target.tagName ? target.tagName.toLowerCase() : "";
    return tag === "input" || tag === "textarea" || tag === "select" || target.isContentEditable;
  }
})();
