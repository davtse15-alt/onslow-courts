const CONFIG = {
  dataUrl: "./data/availability.json",
  liveApiUrl: "",
  ...(window.ONSLOW_VIEWER_CONFIG || {})
};

const STORAGE_KEY = "onslow_courts_access_password";
const BOOKING_SESSION_KEY = "onslow_courts_booking_password";

const state = {
  snapshot: null,
  password: "",
  viewMode: window.matchMedia("(max-width: 680px)").matches ? "day" : "week",
  selectedDayIndex: 0,
  selectedCourt: "ALL",
  availableOnly: false,
  refreshInFlight: false,
  pendingBooking: null,
  bookingInFlight: false,
  pendingCancel: null,
  cancelInFlight: false
};

const els = {
  authGate: document.getElementById("authGate"),
  authForm: document.getElementById("authForm"),
  passwordInput: document.getElementById("passwordInput"),
  rememberPassword: document.getElementById("rememberPassword"),
  unlockBtn: document.getElementById("unlockBtn"),
  unlockBtnLabel: document.getElementById("unlockBtnLabel"),
  authError: document.getElementById("authError"),
  appShell: document.getElementById("appShell"),
  clubTitle: document.getElementById("clubTitle"),
  lastUpdatedText: document.getElementById("lastUpdatedText"),
  refreshBtn: document.getElementById("refreshBtn"),
  refreshBtnLabel: document.getElementById("refreshBtnLabel"),
  lockBtn: document.getElementById("lockBtn"),
  liveBanner: document.getElementById("liveBanner"),
  liveBannerText: document.getElementById("liveBannerText"),
  summaryStrip: document.getElementById("summaryStrip"),
  nextAvailableValue: document.getElementById("nextAvailableValue"),
  jumpNextBtn: document.getElementById("jumpNextBtn"),
  totalOpenValue: document.getElementById("totalOpenValue"),
  todayOpenSub: document.getElementById("todayOpenSub"),
  mineSummaryCard: document.getElementById("mineSummaryCard"),
  totalMineValue: document.getElementById("totalMineValue"),
  nextMineSub: document.getElementById("nextMineSub"),
  jumpMineBtn: document.getElementById("jumpMineBtn"),
  mineLegendItem: document.getElementById("mineLegendItem"),
  bestDayValue: document.getElementById("bestDayValue"),
  bestDaySub: document.getElementById("bestDaySub"),
  viewWeekBtn: document.getElementById("viewWeekBtn"),
  viewDayBtn: document.getElementById("viewDayBtn"),
  courtFilterGroup: document.getElementById("courtFilterGroup"),
  availableOnlyToggle: document.getElementById("availableOnlyToggle"),
  scheduleMount: document.getElementById("scheduleMount"),
  footerScheduleNote: document.getElementById("footerScheduleNote"),
  bookModal: document.getElementById("bookModal"),
  bookForm: document.getElementById("bookForm"),
  bookSlotLabel: document.getElementById("bookSlotLabel"),
  bookQuotaNote: document.getElementById("bookQuotaNote"),
  bookPasswordInput: document.getElementById("bookPasswordInput"),
  rememberBookPassword: document.getElementById("rememberBookPassword"),
  bookError: document.getElementById("bookError"),
  bookCloseBtn: document.getElementById("bookCloseBtn"),
  bookCancelBtn: document.getElementById("bookCancelBtn"),
  bookConfirmBtn: document.getElementById("bookConfirmBtn"),
  bookConfirmLabel: document.getElementById("bookConfirmLabel"),
  cancelModal: document.getElementById("cancelModal"),
  cancelForm: document.getElementById("cancelForm"),
  cancelSlotLabel: document.getElementById("cancelSlotLabel"),
  cancelQuotaNote: document.getElementById("cancelQuotaNote"),
  cancelError: document.getElementById("cancelError"),
  cancelCloseBtn: document.getElementById("cancelCloseBtn"),
  cancelKeepBtn: document.getElementById("cancelKeepBtn"),
  cancelConfirmBtn: document.getElementById("cancelConfirmBtn"),
  cancelConfirmLabel: document.getElementById("cancelConfirmLabel")
};

function getLiveApiBase() {
  return String(CONFIG.liveApiUrl || CONFIG.refreshApiUrl || "").trim().replace(/\/+$/, "");
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function relativeTimeLabel(isoString) {
  if (!isoString) return "Not yet synced";
  const then = Date.parse(isoString);
  if (!Number.isFinite(then)) return "Unknown";
  const diffSec = Math.max(0, Math.round((Date.now() - then) / 1000));
  if (diffSec < 45) return "Just now";
  const mins = Math.round(diffSec / 60);
  if (mins < 60) return `${mins} min${mins === 1 ? "" : "s"} ago`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hrs < 24) return remMins ? `${hrs}h ${remMins}m ago` : `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

function formatLondonClock(isoString, timezone = "Europe/London") {
  const ms = Date.parse(isoString);
  if (!Number.isFinite(ms)) return "";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "short"
  }).format(new Date(ms));
}

function dayHeadingLabel(day, index) {
  if (index === 0) return "Today";
  if (index === 1) return "Tomorrow";
  return day.shortWeekday;
}

function dayShortDate(day) {
  const parts = String(day.label || "").split(" ");
  return parts.length >= 3 ? `${parts[1]} ${parts[2]}` : day.displayDate;
}

function getLondonNowParts(timezone = "Europe/London") {
  const formatter = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  });
  const parts = Object.fromEntries(formatter.formatToParts(new Date()).map((p) => [p.type, p.value]));
  const hour = parts.hour === "24" ? "00" : parts.hour;
  return {
    isoDate: `${parts.year}-${parts.month}-${parts.day}`,
    hhmm: `${hour}:${parts.minute}`
  };
}

function effectiveSlotStatus(day, slot) {
  const rawStatus = slot?.status || "unavailable";
  if (rawStatus !== "available" && rawStatus !== "mine") return rawStatus;
  const tz = state.snapshot?.timezone || "Europe/London";
  const now = getLondonNowParts(tz);
  if (day?.date && day.date < now.isoDate) return "past";
  if (day?.date === now.isoDate && slot?.endTime && slot.endTime !== "00:00" && slot.endTime <= now.hhmm) {
    return "past";
  }
  return rawStatus;
}

function statusDisplayText(status, { compact = false } = {}) {
  switch (status) {
    case "available":
      return "Open";
    case "mine":
      return compact ? "Ours" : "Booked by us";
    case "booked":
      return compact ? "Booked" : "Booked by others";
    case "past":
      return "Past";
    default:
      return "Not open";
  }
}

function showBanner(message, variant = "info") {
  els.liveBannerText.textContent = message;
  els.liveBanner.classList.remove("hidden", "is-error", "is-done");
  if (variant === "error") els.liveBanner.classList.add("is-error");
  if (variant === "done") els.liveBanner.classList.add("is-done");
}

function hideBanner() {
  els.liveBanner.classList.add("hidden");
}

function showAuthError(message) {
  els.authError.textContent = message;
  els.authError.classList.remove("hidden");
}

function hideAuthError() {
  els.authError.classList.add("hidden");
}

function showLockScreen() {
  document.title = "Court Availability";
  els.appShell.classList.add("hidden");
  els.authGate.classList.remove("hidden");
  els.passwordInput.value = "";
  els.passwordInput.focus();
}

function showAppShell() {
  els.authGate.classList.add("hidden");
  els.appShell.classList.remove("hidden");
}

function updateFreshnessDisplay() {
  if (!state.snapshot?.generatedAt) {
    els.lastUpdatedText.textContent = "Waiting for data";
    return;
  }
  const rel = relativeTimeLabel(state.snapshot.generatedAt);
  const clock = formatLondonClock(state.snapshot.generatedAt, state.snapshot.timezone);
  els.lastUpdatedText.textContent = clock ? `${rel} · ${clock}` : rel;
}

function getVisibleCourtNames(snapshot) {
  const courts = snapshot.courts || [];
  if (state.selectedCourt === "ALL" || !courts.includes(state.selectedCourt)) {
    return courts;
  }
  return [state.selectedCourt];
}

function findNextByStatus(snapshot, courtFilter, targetStatus) {
  for (let d = 0; d < (snapshot.days || []).length; d += 1) {
    const day = snapshot.days[d];
    const matches = [];
    for (const court of day.courts || []) {
      if (courtFilter !== "ALL" && court.name !== courtFilter) continue;
      for (const slot of court.slots || []) {
        if (effectiveSlotStatus(day, slot) === targetStatus) {
          matches.push({ dayIndex: d, day, court: court.name, slot });
        }
      }
    }
    if (matches.length > 0) {
      matches.sort((a, b) => a.slot.time.localeCompare(b.slot.time));
      return matches[0];
    }
  }
  return null;
}

function renderSummary() {
  const snapshot = state.snapshot;
  if (!snapshot) return;

  const courts = getVisibleCourtNames(snapshot);
  const courtSet = new Set(courts);

  let totalOpen = 0;
  let totalMine = 0;
  let todayOpen = 0;
  let bestDay = null;

  (snapshot.days || []).forEach((day, idx) => {
    let dayOpen = 0;
    for (const court of day.courts || []) {
      if (!courtSet.has(court.name)) continue;
      for (const s of court.slots || []) {
        const st = effectiveSlotStatus(day, s);
        if (st === "available") dayOpen += 1;
        if (st === "mine") totalMine += 1;
      }
    }
    totalOpen += dayOpen;
    if (idx === 0) todayOpen = dayOpen;
    if (!bestDay || dayOpen > bestDay.openCount) {
      bestDay = { day, index: idx, openCount: dayOpen };
    }
  });

  const next = findNextByStatus(snapshot, state.selectedCourt, "available");
  if (next) {
    const dayPrefix = dayHeadingLabel(next.day, next.dayIndex);
    const courtSuffix = (snapshot.courts || []).length > 1 ? ` · ${next.court}` : "";
    els.nextAvailableValue.textContent = `${dayPrefix} ${next.slot.time}${courtSuffix}`;
    els.jumpNextBtn.classList.remove("hidden");
    els.jumpNextBtn.onclick = () => {
      state.selectedDayIndex = next.dayIndex;
      setViewMode("day");
    };
  } else {
    els.nextAvailableValue.textContent = "None open";
    els.jumpNextBtn.classList.add("hidden");
  }

  els.totalOpenValue.textContent = `${totalOpen} ${totalOpen === 1 ? "hour" : "hours"}`;
  els.todayOpenSub.textContent = todayOpen > 0 ? `${todayOpen} open today` : "No open slots left today";

  const accountsConfigured = Number(snapshot.accountsConfigured || 0);
  const accountsChecked = Number(snapshot.accountsChecked || 0);
  const showMineCard = accountsConfigured > 0 || accountsChecked > 0 || totalMine > 0;
  els.mineSummaryCard.classList.toggle("hidden", !showMineCard);
  els.summaryStrip.classList.toggle("has-four", showMineCard);
  if (els.mineLegendItem) {
    els.mineLegendItem.classList.toggle("hidden", !showMineCard);
  }
  if (showMineCard) {
    els.totalMineValue.textContent = `${totalMine} ${totalMine === 1 ? "hour" : "hours"}`;
    const statuses = Array.isArray(snapshot.accountStatuses) ? snapshot.accountStatuses : [];
    const failedAccounts = statuses
      .map((reason, idx) => (reason && reason !== "ok" ? `Account ${idx + 1} (${reason})` : null))
      .filter(Boolean);
    const nextMine = findNextByStatus(snapshot, state.selectedCourt, "mine");

    if (nextMine) {
      const dayPrefix = nextMine.dayIndex <= 1
        ? dayHeadingLabel(nextMine.day, nextMine.dayIndex)
        : nextMine.day.label;
      els.nextMineSub.textContent = failedAccounts.length
        ? `Next: ${dayPrefix} ${nextMine.slot.time} · ${failedAccounts.join(", ")}`
        : `Next: ${dayPrefix} ${nextMine.slot.time}`;
      els.jumpMineBtn.classList.remove("hidden");
      els.jumpMineBtn.onclick = () => {
        state.selectedDayIndex = nextMine.dayIndex;
        setViewMode("day");
      };
    } else if (failedAccounts.length) {
      els.nextMineSub.textContent = `Login issue: ${failedAccounts.join(", ")}`;
      els.jumpMineBtn.classList.add("hidden");
    } else if (accountsConfigured > 0 && accountsChecked < accountsConfigured) {
      els.nextMineSub.textContent = `Login check: ${accountsChecked}/${accountsConfigured} accounts OK`;
      els.jumpMineBtn.classList.add("hidden");
    } else {
      els.nextMineSub.textContent = "None booked in next 8 days";
      els.jumpMineBtn.classList.add("hidden");
    }

    if (failedAccounts.length && !state.refreshInFlight) {
      showBanner(
        `Could not log into ${failedAccounts.join(", ")} — check ONSLOW_USERNAME/PASSWORD secrets in Cloudflare.`,
        "error"
      );
    }
  }

  if (bestDay && bestDay.openCount > 0) {
    const label = bestDay.index <= 1 ? dayHeadingLabel(bestDay.day, bestDay.index) : bestDay.day.label;
    els.bestDayValue.textContent = label;
    els.bestDaySub.textContent = `${bestDay.openCount} open ${bestDay.openCount === 1 ? "slot" : "slots"}`;
  } else {
    els.bestDayValue.textContent = "Fully booked";
    els.bestDaySub.textContent = "Check back after 07:00 release";
  }
}

function renderCourtFilters() {
  const courts = state.snapshot?.courts || [];
  if (courts.length <= 1) {
    els.courtFilterGroup.classList.add("hidden");
    els.courtFilterGroup.innerHTML = "";
    return;
  }

  els.courtFilterGroup.classList.remove("hidden");
  const options = ["ALL", ...courts];
  els.courtFilterGroup.innerHTML = options
    .map((option) => {
      const label = option === "ALL" ? `All courts (${courts.length})` : option;
      const active = state.selectedCourt === option ? "active" : "";
      return `<button class="court-pill ${active}" type="button" data-court="${escapeHtml(option)}">${escapeHtml(label)}</button>`;
    })
    .join("");

  els.courtFilterGroup.querySelectorAll(".court-pill").forEach((button) => {
    button.addEventListener("click", () => {
      state.selectedCourt = button.dataset.court || "ALL";
      renderAll();
    });
  });
}

function renderWeekView() {
  const snapshot = state.snapshot;
  const days = snapshot.days || [];
  const times = snapshot.times || [];
  const visibleCourts = getVisibleCourtNames(snapshot);

  if (!days.length || !visibleCourts.length) {
    els.scheduleMount.innerHTML = `<div class="empty-state">No court schedule data is available yet.</div>`;
    return;
  }

  const sectionsHtml = visibleCourts
    .map((courtName) => {
      const dayOpenCounts = days.map((day) => {
        const courtObj = (day.courts || []).find((c) => c.name === courtName);
        return (courtObj?.slots || []).filter((s) => effectiveSlotStatus(day, s) === "available").length;
      });
      const totalCourtOpen = dayOpenCounts.reduce((a, b) => a + b, 0);

      const headerCells = days
        .map((day, idx) => {
          const openCount = dayOpenCounts[idx];
          const badgeClass = openCount > 0 ? "has-open" : "no-open";
          const todayClass = idx === 0 ? "is-today" : "";
          return `
            <th>
              <button class="day-header-btn" type="button" data-jump-day="${idx}" title="Open ${escapeHtml(day.label)} in day view">
                <span class="day-head-weekday ${todayClass}">${escapeHtml(dayHeadingLabel(day, idx))}</span>
                <span class="day-head-date">${escapeHtml(dayShortDate(day))}</span>
                <span class="day-head-badge ${badgeClass}">${openCount} open</span>
              </button>
            </th>
          `;
        })
        .join("");

      const canBook = Boolean(getLiveApiBase());
      const bodyRows = times
        .map((time) => {
          let rowHasOpen = false;
          const cells = days
            .map((day) => {
              const courtObj = (day.courts || []).find((c) => c.name === courtName);
              const slot = (courtObj?.slots || []).find((s) => s.time === time);
              const status = effectiveSlotStatus(day, slot);
              if (status === "available") rowHasOpen = true;
              const dimmed = state.availableOnly && status !== "available" ? "is-dimmed" : "";
              const label = status === "available" ? time : statusDisplayText(status, { compact: true });
              const tooltip = status === "available" && canBook
                ? `Click to book ${courtName} · ${day.label} · ${time}–${slot?.endTime || ""}`
                : status === "mine" && canBook
                  ? `Click to cancel our booking · ${courtName} · ${day.label} · ${time}–${slot?.endTime || ""}`
                  : `${day.label} · ${time}–${slot?.endTime || ""} · ${courtName}: ${statusDisplayText(status)}`;
              if (status === "available" && canBook) {
                return `<td><button type="button" class="slot-cell status-available slot-bookable ${dimmed}" title="${escapeHtml(tooltip)}" data-book-date="${escapeHtml(day.date)}" data-book-display="${escapeHtml(day.displayDate)}" data-book-label="${escapeHtml(day.label)}" data-book-time="${escapeHtml(time)}" data-book-end="${escapeHtml(slot?.endTime || "")}" data-book-court="${escapeHtml(courtName)}">${escapeHtml(label)}</button></td>`;
              }
              if (status === "mine" && canBook) {
                return `<td><button type="button" class="slot-cell status-mine slot-cancellable ${dimmed}" title="${escapeHtml(tooltip)}" data-cancel-date="${escapeHtml(day.date)}" data-cancel-display="${escapeHtml(day.displayDate)}" data-cancel-label="${escapeHtml(day.label)}" data-cancel-time="${escapeHtml(time)}" data-cancel-end="${escapeHtml(slot?.endTime || "")}" data-cancel-court="${escapeHtml(courtName)}">${escapeHtml(label)}</button></td>`;
              }
              return `<td><div class="slot-cell status-${escapeHtml(status)} ${dimmed}" title="${escapeHtml(tooltip)}">${escapeHtml(label)}</div></td>`;
            })
            .join("");

          const rowHidden = state.availableOnly && !rowHasOpen ? "row-hidden" : "";
          return `<tr class="${rowHidden}"><th class="time-col" scope="row">${escapeHtml(time)}</th>${cells}</tr>`;
        })
        .join("");

      const noOpenBanner = state.availableOnly && totalCourtOpen === 0
        ? `<div class="empty-state" style="border:none;border-radius:0;">No open hours for ${escapeHtml(courtName)} in the next ${days.length} days.</div>`
        : "";

      return `
        <section class="court-section" aria-label="${escapeHtml(courtName)} weekly availability">
          <div class="court-section-head">
            <h2>${escapeHtml(courtName)}</h2>
            <span class="court-open-count">${totalCourtOpen} open ${totalCourtOpen === 1 ? "hour" : "hours"}</span>
          </div>
          ${noOpenBanner || `
            <div class="matrix-scroll">
              <table class="availability-table">
                <thead>
                  <tr>
                    <th class="time-col">Time</th>
                    ${headerCells}
                  </tr>
                </thead>
                <tbody>${bodyRows}</tbody>
              </table>
            </div>
          `}
        </section>
      `;
    })
    .join("");

  els.scheduleMount.innerHTML = sectionsHtml;

  els.scheduleMount.querySelectorAll("[data-jump-day]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.selectedDayIndex = Number(btn.dataset.jumpDay || 0);
      setViewMode("day");
    });
  });

  bindSlotActionButtons();
}

function renderDayView() {
  const snapshot = state.snapshot;
  const days = snapshot.days || [];
  if (!days.length) {
    els.scheduleMount.innerHTML = `<div class="empty-state">No court schedule data is available yet.</div>`;
    return;
  }

  if (state.selectedDayIndex >= days.length) state.selectedDayIndex = 0;
  const visibleCourts = new Set(getVisibleCourtNames(snapshot));
  const canBook = Boolean(getLiveApiBase());

  const pickerHtml = days
    .map((day, idx) => {
      const openCount = (day.courts || [])
        .filter((c) => visibleCourts.has(c.name))
        .reduce((sum, c) => sum + (c.slots || []).filter((s) => effectiveSlotStatus(day, s) === "available").length, 0);
      const active = idx === state.selectedDayIndex ? "active" : "";
      return `
        <button class="day-tab ${active}" type="button" data-day-index="${idx}">
          <span class="day-tab-top">${escapeHtml(dayHeadingLabel(day, idx))}</span>
          <span class="day-tab-date">${escapeHtml(dayShortDate(day))}</span>
          <span class="day-tab-open ${openCount === 0 ? "zero" : ""}">${openCount} open</span>
        </button>
      `;
    })
    .join("");

  const activeDay = days[state.selectedDayIndex];
  const courts = (activeDay.courts || []).filter((c) => visibleCourts.has(c.name));

  const cardsHtml = courts
    .map((court) => {
      const slots = (court.slots || [])
        .map((slot) => ({ ...slot, effectiveStatus: effectiveSlotStatus(activeDay, slot) }))
        .filter((slot) => !state.availableOnly || slot.effectiveStatus === "available");
      const openCount = (court.slots || []).filter((s) => effectiveSlotStatus(activeDay, s) === "available").length;

      const listHtml = slots.length
        ? `<ul class="day-slot-list">${slots
            .map((slot) => {
              if (slot.effectiveStatus === "available" && canBook) {
                return `
                  <li>
                    <button type="button" class="day-slot-row status-available slot-bookable"
                      data-book-date="${escapeHtml(activeDay.date)}"
                      data-book-display="${escapeHtml(activeDay.displayDate)}"
                      data-book-label="${escapeHtml(activeDay.label)}"
                      data-book-time="${escapeHtml(slot.time)}"
                      data-book-end="${escapeHtml(slot.endTime)}"
                      data-book-court="${escapeHtml(court.name)}">
                      <span class="day-slot-time">${escapeHtml(slot.time)} – ${escapeHtml(slot.endTime)}</span>
                      <span class="day-slot-status">Open · Book →</span>
                    </button>
                  </li>`;
              }
              if (slot.effectiveStatus === "mine" && canBook) {
                return `
                  <li>
                    <button type="button" class="day-slot-row status-mine slot-cancellable"
                      data-cancel-date="${escapeHtml(activeDay.date)}"
                      data-cancel-display="${escapeHtml(activeDay.displayDate)}"
                      data-cancel-label="${escapeHtml(activeDay.label)}"
                      data-cancel-time="${escapeHtml(slot.time)}"
                      data-cancel-end="${escapeHtml(slot.endTime)}"
                      data-cancel-court="${escapeHtml(court.name)}">
                      <span class="day-slot-time">${escapeHtml(slot.time)} – ${escapeHtml(slot.endTime)}</span>
                      <span class="day-slot-status">Booked by us · Cancel ×</span>
                    </button>
                  </li>`;
              }
              return `
                <li class="day-slot-row status-${escapeHtml(slot.effectiveStatus)}">
                  <span class="day-slot-time">${escapeHtml(slot.time)} – ${escapeHtml(slot.endTime)}</span>
                  <span class="day-slot-status">${escapeHtml(statusDisplayText(slot.effectiveStatus))}</span>
                </li>`;
            })
            .join("")}</ul>`
        : `<div class="empty-state" style="border:none;border-radius:0;">No open slots for ${escapeHtml(court.name)} on ${escapeHtml(activeDay.label)}.</div>`;

      return `
        <article class="day-court-card">
          <div class="court-section-head">
            <h2>${escapeHtml(court.name)} · ${escapeHtml(activeDay.label)}</h2>
            <span class="court-open-count">${openCount} open</span>
          </div>
          ${listHtml}
        </article>
      `;
    })
    .join("");

  const existingPicker = els.scheduleMount.querySelector(".day-picker");
  const prevScrollLeft = existingPicker ? existingPicker.scrollLeft : null;

  els.scheduleMount.innerHTML = `
    <div class="day-picker" role="tablist" aria-label="Choose day">${pickerHtml}</div>
    <div class="day-courts-grid">${cardsHtml}</div>
  `;

  const newPicker = els.scheduleMount.querySelector(".day-picker");
  if (newPicker) {
    if (prevScrollLeft !== null) {
      newPicker.scrollLeft = prevScrollLeft;
    } else {
      const activeTab = newPicker.querySelector(".day-tab.active");
      if (activeTab) {
        newPicker.scrollLeft = Math.max(
          0,
          activeTab.offsetLeft - (newPicker.clientWidth - activeTab.offsetWidth) / 2
        );
      }
    }
  }

  els.scheduleMount.querySelectorAll("[data-day-index]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.selectedDayIndex = Number(btn.dataset.dayIndex || 0);
      renderDayView();
    });
  });

  bindSlotActionButtons();
}

function setViewMode(mode) {
  state.viewMode = mode;
  els.viewWeekBtn.classList.toggle("active", mode === "week");
  els.viewWeekBtn.setAttribute("aria-selected", String(mode === "week"));
  els.viewDayBtn.classList.toggle("active", mode === "day");
  els.viewDayBtn.setAttribute("aria-selected", String(mode === "day"));
  renderSchedule();
}

function renderSchedule() {
  if (!state.snapshot) return;
  if (state.viewMode === "day") {
    renderDayView();
  } else {
    renderWeekView();
  }
}

function renderAll() {
  if (!state.snapshot) return;
  if (state.snapshot.clubName) {
    els.clubTitle.textContent = state.snapshot.clubName;
    document.title = `${state.snapshot.clubName} — Court Availability`;
  }
  updateFreshnessDisplay();
  renderCourtFilters();
  renderSummary();
  renderSchedule();
}

async function fetchLiveFromWorker(password, { force = false, fresh = false } = {}) {
  const apiBase = getLiveApiBase();
  const params = new URLSearchParams();
  if (force) params.set("force", "1");
  if (fresh) params.set("fresh", "1");
  const qs = params.toString();
  const url = `${apiBase}/availability${qs ? `?${qs}` : ""}`;
  const response = await fetch(url, {
    method: "GET",
    cache: "no-store",
    headers: {
      Accept: "application/json",
      "X-Access-Password": password
    }
  });

  const data = await response.json().catch(() => ({}));
  if (response.status === 401) {
    const err = new Error(data.error || "Incorrect password.");
    err.unauthorized = true;
    throw err;
  }
  if (!response.ok) {
    throw new Error(data.error || `Live refresh failed (HTTP ${response.status}).`);
  }
  return data;
}

async function fetchStaticSnapshot() {
  const url = new URL(CONFIG.dataUrl, window.location.href);
  url.searchParams.set("t", String(Date.now()));
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) {
    throw new Error(`Could not load court data (HTTP ${response.status}).`);
  }
  return response.json();
}

async function handleRefreshClick() {
  if (state.refreshInFlight) return;
  state.refreshInFlight = true;
  els.refreshBtn.disabled = true;
  els.refreshBtn.classList.add("is-spinning");
  els.refreshBtnLabel.textContent = "Refreshing...";

  const apiBase = getLiveApiBase();
  try {
    if (apiBase) {
      showBanner("Fetching live court availability from Onslow Square...");
      const fresh = await fetchLiveFromWorker(state.password, { force: true });
      state.snapshot = fresh;
      renderAll();
      showBanner("Court availability refreshed live just now!", "done");
      setTimeout(hideBanner, 3500);
    } else {
      showBanner("Checking latest published snapshot...");
      const fresh = await fetchStaticSnapshot();
      state.snapshot = fresh;
      renderAll();
      showBanner("Showing latest published snapshot (auto-updates every 3 hours).", "done");
      setTimeout(hideBanner, 4500);
    }
  } catch (error) {
    if (error.unauthorized) {
      localStorage.removeItem(STORAGE_KEY);
      state.password = "";
      showLockScreen();
      showAuthError("Password changed or expired. Please enter the password again.");
      return;
    }
    showBanner(error.message || "Could not refresh court availability right now.", "error");
  } finally {
    state.refreshInFlight = false;
    els.refreshBtn.disabled = false;
    els.refreshBtn.classList.remove("is-spinning");
    els.refreshBtnLabel.textContent = apiBase ? "Refresh live" : "Refresh";
  }
}

async function unlockWithPassword(password, remember) {
  hideAuthError();
  els.unlockBtn.disabled = true;
  els.unlockBtnLabel.textContent = "Checking live courts...";

  try {
    const data = await fetchLiveFromWorker(password, { force: false });
    state.password = password;
    state.snapshot = data;
    if (remember) {
      localStorage.setItem(STORAGE_KEY, password);
    } else {
      localStorage.removeItem(STORAGE_KEY);
    }
    showAppShell();
    renderAll();
  } catch (error) {
    if (error.unauthorized) {
      localStorage.removeItem(STORAGE_KEY);
    }
    showLockScreen();
    showAuthError(error.message || "Could not unlock schedule.");
  } finally {
    els.unlockBtn.disabled = false;
    els.unlockBtnLabel.textContent = "Unlock live schedule";
  }
}

function countActiveMineSlots(snapshot) {
  let count = 0;
  for (const day of snapshot?.days || []) {
    for (const court of day.courts || []) {
      for (const slot of court.slots || []) {
        if (effectiveSlotStatus(day, slot) === "mine") count += 1;
      }
    }
  }
  return count;
}

function applyOptimisticSlotStatus(slotInfo, nextStatus) {
  if (!state.snapshot?.days) return;
  for (const day of state.snapshot.days) {
    if (day.date !== slotInfo.date && day.displayDate !== slotInfo.displayDate) continue;
    for (const court of day.courts || []) {
      if (court.name !== slotInfo.court) continue;
      for (const slot of court.slots || []) {
        if (slot.time === slotInfo.time) {
          slot.status = nextStatus;
        }
      }
    }
  }
  if (state.snapshot.summary) {
    state.snapshot.summary.totalMine = countActiveMineSlots(state.snapshot);
  }
}

function bindSlotActionButtons() {
  els.scheduleMount.querySelectorAll("[data-book-display]").forEach((btn) => {
    btn.addEventListener("click", () => {
      openBookModal({
        date: btn.dataset.bookDate || "",
        displayDate: btn.dataset.bookDisplay || "",
        label: btn.dataset.bookLabel || "",
        time: btn.dataset.bookTime || "",
        endTime: btn.dataset.bookEnd || "",
        court: btn.dataset.bookCourt || "Court 1"
      });
    });
  });

  els.scheduleMount.querySelectorAll("[data-cancel-display]").forEach((btn) => {
    btn.addEventListener("click", () => {
      openCancelModal({
        date: btn.dataset.cancelDate || "",
        displayDate: btn.dataset.cancelDisplay || "",
        label: btn.dataset.cancelLabel || "",
        time: btn.dataset.cancelTime || "",
        endTime: btn.dataset.cancelEnd || "",
        court: btn.dataset.cancelCourt || "Court 1"
      });
    });
  });
}

function showBookError(message) {
  els.bookError.textContent = message;
  els.bookError.classList.remove("hidden");
}

function hideBookError() {
  els.bookError.classList.add("hidden");
}

function openBookModal(slotInfo) {
  if (!els.bookModal || state.bookingInFlight || state.cancelInFlight) return;
  state.pendingBooking = slotInfo;
  hideBookError();

  els.bookSlotLabel.textContent = `${slotInfo.court} · ${slotInfo.label} · ${slotInfo.time} – ${slotInfo.endTime}`;

  const accountsConfigured = Number(state.snapshot?.accountsConfigured || 0);
  const totalMine = countActiveMineSlots(state.snapshot);
  if (accountsConfigured > 0) {
    const maxSlots = accountsConfigured * 3;
    els.bookQuotaNote.textContent =
      totalMine >= maxSlots
        ? `Household limit: ${totalMine} of ${maxSlots} bookings used (may be rejected unless one is cancelled).`
        : `Household bookings: ${totalMine} of ${maxSlots} used (3 max per account; auto-selects an open account).`;
  } else {
    els.bookQuotaNote.textContent = "Confirm to book this court now.";
  }

  els.bookConfirmBtn.disabled = false;
  els.bookCancelBtn.disabled = false;
  els.bookConfirmLabel.textContent = "Confirm booking";
  els.bookModal.classList.remove("hidden");
  els.bookConfirmBtn.focus();
}

function closeBookModal() {
  if (state.bookingInFlight) return;
  state.pendingBooking = null;
  hideBookError();
  els.bookModal?.classList.add("hidden");
}

async function submitBooking(event) {
  event.preventDefault();
  if (state.bookingInFlight || !state.pendingBooking) return;

  const slotInfo = state.pendingBooking;
  const apiBase = getLiveApiBase();
  state.bookingInFlight = true;
  hideBookError();
  els.bookConfirmBtn.disabled = true;
  els.bookCancelBtn.disabled = true;
  els.bookConfirmLabel.textContent = "Booking...";

  try {
    const response = await fetch(`${apiBase}/book`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "X-Access-Password": state.password
      },
      body: JSON.stringify({
        date: slotInfo.date,
        displayDate: slotInfo.displayDate,
        time: slotInfo.time,
        court: slotInfo.court
      })
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.ok) {
      throw new Error(data.error || `Booking failed (HTTP ${response.status}).`);
    }

    state.bookingInFlight = false;
    closeBookModal();
    applyOptimisticSlotStatus(slotInfo, "mine");
    renderAll();

    const fallbackNote = data.fallbackUsed ? " (used 2nd household account — 1st was at 3/3)" : "";
    showBanner(`Booked ${slotInfo.court} · ${slotInfo.label} · ${slotInfo.time}–${slotInfo.endTime}!${fallbackNote}`, "done");

    // Refresh live grid so all 8 days stay reconciled with Onslow Square
    const fresh = await fetchLiveFromWorker(state.password, { force: true, fresh: true }).catch(() => null);
    if (fresh) {
      state.snapshot = fresh;
      renderAll();
    }
    setTimeout(hideBanner, 6500);
  } catch (error) {
    showBookError(error.message || "Could not complete booking.");
  } finally {
    state.bookingInFlight = false;
    els.bookConfirmBtn.disabled = false;
    els.bookCancelBtn.disabled = false;
    els.bookConfirmLabel.textContent = "Confirm booking";
  }
}

function showCancelError(message) {
  els.cancelError.textContent = message;
  els.cancelError.classList.remove("hidden");
}

function hideCancelError() {
  els.cancelError.classList.add("hidden");
}

function openCancelModal(slotInfo) {
  if (!els.cancelModal || state.cancelInFlight || state.bookingInFlight) return;
  state.pendingCancel = slotInfo;
  hideCancelError();

  els.cancelSlotLabel.textContent = `${slotInfo.court} · ${slotInfo.label} · ${slotInfo.time} – ${slotInfo.endTime}`;
  els.cancelConfirmBtn.disabled = false;
  els.cancelKeepBtn.disabled = false;
  els.cancelConfirmLabel.textContent = "Cancel booking";
  els.cancelModal.classList.remove("hidden");
  els.cancelKeepBtn.focus();
}

function closeCancelModal() {
  if (state.cancelInFlight) return;
  state.pendingCancel = null;
  hideCancelError();
  els.cancelModal?.classList.add("hidden");
}

async function submitCancel(event) {
  event.preventDefault();
  if (state.cancelInFlight || !state.pendingCancel) return;

  const slotInfo = state.pendingCancel;
  const apiBase = getLiveApiBase();
  state.cancelInFlight = true;
  hideCancelError();
  els.cancelConfirmBtn.disabled = true;
  els.cancelKeepBtn.disabled = true;
  els.cancelConfirmLabel.textContent = "Cancelling...";

  try {
    const response = await fetch(`${apiBase}/cancel`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "X-Access-Password": state.password
      },
      body: JSON.stringify({
        date: slotInfo.date,
        displayDate: slotInfo.displayDate,
        time: slotInfo.time,
        court: slotInfo.court
      })
    });

    const data = await response.json().catch(() => ({}));
    if (response.status === 404 && data.code === "booking-not-found") {
      state.cancelInFlight = false;
      closeCancelModal();
      showBanner("That booking was already cancelled — refreshing schedule...", "done");
      const fresh = await fetchLiveFromWorker(state.password, { force: true, fresh: true }).catch(() => null);
      if (fresh) {
        state.snapshot = fresh;
        renderAll();
      }
      setTimeout(hideBanner, 5500);
      return;
    }

    if (!response.ok || !data.ok) {
      throw new Error(data.error || `Cancellation failed (HTTP ${response.status}).`);
    }

    state.cancelInFlight = false;
    closeCancelModal();
    applyOptimisticSlotStatus(slotInfo, "available");
    renderAll();

    showBanner(`Cancelled ${slotInfo.court} · ${slotInfo.label} · ${slotInfo.time}–${slotInfo.endTime}.`, "done");

    const fresh = await fetchLiveFromWorker(state.password, { force: true, fresh: true }).catch(() => null);
    if (fresh) {
      state.snapshot = fresh;
      renderAll();
    }
    setTimeout(hideBanner, 6500);
  } catch (error) {
    showCancelError(error.message || "Could not cancel booking.");
  } finally {
    state.cancelInFlight = false;
    els.cancelConfirmBtn.disabled = false;
    els.cancelKeepBtn.disabled = false;
    els.cancelConfirmLabel.textContent = "Cancel booking";
  }
}

async function init() {
  const apiBase = getLiveApiBase();

  els.viewWeekBtn.addEventListener("click", () => setViewMode("week"));
  els.viewDayBtn.addEventListener("click", () => setViewMode("day"));
  els.availableOnlyToggle.addEventListener("change", (event) => {
    state.availableOnly = Boolean(event.target.checked);
    renderSchedule();
  });
  els.refreshBtn.addEventListener("click", handleRefreshClick);

  els.lockBtn.addEventListener("click", () => {
    localStorage.removeItem(STORAGE_KEY);
    sessionStorage.removeItem(BOOKING_SESSION_KEY);
    state.password = "";
    state.snapshot = null;
    hideBanner();
    showLockScreen();
  });

  els.authForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const pwd = els.passwordInput.value.trim();
    if (!pwd) return;
    unlockWithPassword(pwd, Boolean(els.rememberPassword.checked));
  });

  if (els.bookForm) {
    els.bookForm.addEventListener("submit", submitBooking);
    els.bookCloseBtn?.addEventListener("click", closeBookModal);
    els.bookCancelBtn?.addEventListener("click", closeBookModal);
    els.bookModal?.addEventListener("click", (event) => {
      if (event.target === els.bookModal) closeBookModal();
    });
  }

  if (els.cancelForm) {
    els.cancelForm.addEventListener("submit", submitCancel);
    els.cancelCloseBtn?.addEventListener("click", closeCancelModal);
    els.cancelKeepBtn?.addEventListener("click", closeCancelModal);
    els.cancelModal?.addEventListener("click", (event) => {
      if (event.target === els.cancelModal) closeCancelModal();
    });
  }

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (!els.bookModal?.classList.contains("hidden")) closeBookModal();
    if (!els.cancelModal?.classList.contains("hidden")) closeCancelModal();
  });

  setViewMode(state.viewMode);

  if (apiBase) {
    els.refreshBtnLabel.textContent = "Refresh live";
    els.lockBtn.classList.remove("hidden");
    els.footerScheduleNote.textContent =
      "Private availability view. Click any green slot to book, or any blue 'Ours' slot to cancel.";

    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      await unlockWithPassword(saved, true);
    } else {
      showLockScreen();
    }
  } else {
    els.refreshBtnLabel.textContent = "Refresh";
    els.footerScheduleNote.textContent =
      "Read-only availability mirror. No member names or account details are displayed. Refreshes automatically every 3 hours.";
    showAppShell();
    try {
      state.snapshot = await fetchStaticSnapshot();
      renderAll();
    } catch (error) {
      els.scheduleMount.innerHTML = `
        <div class="empty-state">
          <p><strong>Waiting for the first availability snapshot.</strong></p>
          <p>${escapeHtml(error.message)}</p>
        </div>
      `;
    }
  }

  setInterval(() => {
    updateFreshnessDisplay();
    if (state.snapshot) {
      renderSummary();
      renderSchedule();
    }
  }, 30000);
}

init();
