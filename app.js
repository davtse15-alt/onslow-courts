const CONFIG = {
  dataUrl: "./data/availability.json",
  refreshApiUrl: "",
  autoRefreshAfterMinutes: 15,
  ...(window.ONSLOW_VIEWER_CONFIG || {})
};

const state = {
  snapshot: null,
  viewMode: window.matchMedia("(max-width: 680px)").matches ? "day" : "week",
  selectedDayIndex: 0,
  selectedCourt: "ALL",
  availableOnly: false,
  refreshInFlight: false,
  autoRefreshTriggered: false
};

const els = {
  clubTitle: document.getElementById("clubTitle"),
  lastUpdatedText: document.getElementById("lastUpdatedText"),
  refreshBtn: document.getElementById("refreshBtn"),
  refreshBtnLabel: document.getElementById("refreshBtnLabel"),
  liveBanner: document.getElementById("liveBanner"),
  liveBannerText: document.getElementById("liveBannerText"),
  nextAvailableValue: document.getElementById("nextAvailableValue"),
  jumpNextBtn: document.getElementById("jumpNextBtn"),
  totalOpenValue: document.getElementById("totalOpenValue"),
  todayOpenSub: document.getElementById("todayOpenSub"),
  bestDayValue: document.getElementById("bestDayValue"),
  bestDaySub: document.getElementById("bestDaySub"),
  viewWeekBtn: document.getElementById("viewWeekBtn"),
  viewDayBtn: document.getElementById("viewDayBtn"),
  courtFilterGroup: document.getElementById("courtFilterGroup"),
  availableOnlyToggle: document.getElementById("availableOnlyToggle"),
  scheduleMount: document.getElementById("scheduleMount"),
  footerScheduleNote: document.getElementById("footerScheduleNote")
};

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
  if (rawStatus !== "available") return rawStatus;
  const tz = state.snapshot?.timezone || "Europe/London";
  const now = getLondonNowParts(tz);
  if (day?.date && day.date < now.isoDate) return "past";
  if (day?.date === now.isoDate && slot?.endTime && slot.endTime !== "00:00" && slot.endTime <= now.hhmm) {
    return "past";
  }
  return rawStatus;
}

function statusDisplayText(status) {
  switch (status) {
    case "available":
      return "Open";
    case "booked":
      return "Booked";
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

function updateFreshnessDisplay() {
  if (!state.snapshot?.generatedAt) {
    els.lastUpdatedText.textContent = "Waiting for first sync";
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

function findNextAvailable(snapshot, courtFilter) {
  for (let d = 0; d < (snapshot.days || []).length; d += 1) {
    const day = snapshot.days[d];
    const openSlots = [];
    for (const court of day.courts || []) {
      if (courtFilter !== "ALL" && court.name !== courtFilter) continue;
      for (const slot of court.slots || []) {
        if (effectiveSlotStatus(day, slot) === "available") {
          openSlots.push({ dayIndex: d, day, court: court.name, slot });
        }
      }
    }
    if (openSlots.length > 0) {
      openSlots.sort((a, b) => a.slot.time.localeCompare(b.slot.time));
      return openSlots[0];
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
  let todayOpen = 0;
  let bestDay = null;

  (snapshot.days || []).forEach((day, idx) => {
    let dayOpen = 0;
    for (const court of day.courts || []) {
      if (!courtSet.has(court.name)) continue;
      dayOpen += (court.slots || []).filter((s) => effectiveSlotStatus(day, s) === "available").length;
    }
    totalOpen += dayOpen;
    if (idx === 0) todayOpen = dayOpen;
    if (!bestDay || dayOpen > bestDay.openCount) {
      bestDay = { day, index: idx, openCount: dayOpen };
    }
  });

  const next = findNextAvailable(snapshot, state.selectedCourt);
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
  els.todayOpenSub.textContent = todayOpen > 0
    ? `${todayOpen} open today`
    : "No open slots left today";

  if (bestDay && bestDay.openCount > 0) {
    const label = bestDay.index <= 1
      ? dayHeadingLabel(bestDay.day, bestDay.index)
      : bestDay.day.label;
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
              const label = status === "available" ? time : statusDisplayText(status);
              const tooltip = `${day.label} · ${time}–${slot?.endTime || ""} · ${courtName}: ${statusDisplayText(status)}`;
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
            .map(
              (slot) => `
              <li class="day-slot-row status-${escapeHtml(slot.effectiveStatus)}">
                <span class="day-slot-time">${escapeHtml(slot.time)} – ${escapeHtml(slot.endTime)}</span>
                <span class="day-slot-status">${escapeHtml(statusDisplayText(slot.effectiveStatus))}</span>
              </li>`
            )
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

  els.scheduleMount.innerHTML = `
    <div class="day-picker" role="tablist" aria-label="Choose day">${pickerHtml}</div>
    <div class="day-courts-grid">${cardsHtml}</div>
  `;

  els.scheduleMount.querySelectorAll("[data-day-index]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.selectedDayIndex = Number(btn.dataset.dayIndex || 0);
      renderDayView();
    });
  });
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
  }
  updateFreshnessDisplay();
  renderCourtFilters();
  renderSummary();
  renderSchedule();
}

async function fetchSnapshot() {
  const url = new URL(CONFIG.dataUrl, window.location.href);
  url.searchParams.set("t", String(Date.now()));
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) {
    throw new Error(`Could not load court data (HTTP ${response.status}).`);
  }
  return response.json();
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function triggerLiveRefresh({ automatic = false } = {}) {
  if (state.refreshInFlight) return;
  state.refreshInFlight = true;
  els.refreshBtn.disabled = true;
  els.refreshBtn.classList.add("is-spinning");
  els.refreshBtnLabel.textContent = "Checking...";

  const previousGeneratedAt = state.snapshot?.generatedAt || "";
  const apiBase = String(CONFIG.refreshApiUrl || "").replace(/\/+$/, "");

  try {
    if (!apiBase) {
      showBanner("Checking for the latest published court snapshot...");
      const fresh = await fetchSnapshot();
      state.snapshot = fresh;
      renderAll();
      if (fresh.generatedAt && fresh.generatedAt !== previousGeneratedAt) {
        showBanner("Loaded newer court availability!", "done");
      } else {
        showBanner("Showing the latest published snapshot (auto-refreshes every 3 hours).", "done");
      }
      setTimeout(hideBanner, 4500);
      return;
    }

    showBanner(
      automatic
        ? "Snapshot is older than 15 mins — requesting a fresh live check from Onslow Square..."
        : "Requesting a fresh live check from Onslow Square..."
    );

    const triggerResp = await fetch(`${apiBase}/refresh`, {
      method: "POST",
      headers: { Accept: "application/json" }
    });
    const triggerData = await triggerResp.json().catch(() => ({}));
    if (!triggerResp.ok) {
      throw new Error(triggerData.error || `Refresh request failed (HTTP ${triggerResp.status}).`);
    }

    if (triggerData.status === "cooldown") {
      const fresh = await fetchSnapshot().catch(() => null);
      if (fresh) {
        state.snapshot = fresh;
        renderAll();
      }
      showBanner(
        `Courts were just checked ${triggerData.secondsAgo ?? "moments"}s ago — showing the latest data.`,
        "done"
      );
      setTimeout(hideBanner, 5000);
      return;
    }

    showBanner("Live check running — reading all 8 days from Onslow Square (~35–50 seconds)...");

    const deadline = Date.now() + 140000;
    let updated = false;
    while (Date.now() < deadline) {
      await sleep(4500);
      try {
        const statusResp = await fetch(`${apiBase}/status`, { cache: "no-store" });
        if (statusResp.ok) {
          const statusData = await statusResp.json();
          if (statusData.status === "in_progress") {
            showBanner("Reading Onslow Square booking grid (8 days)...");
          } else if (statusData.status === "completed") {
            if (statusData.conclusion && statusData.conclusion !== "success") {
              throw new Error(`Live check ended with status: ${statusData.conclusion}.`);
            }
            showBanner("Publishing refreshed schedule to the page...");
          }
        }
      } catch (pollErr) {
        if (/Live check ended/.test(pollErr.message)) throw pollErr;
      }

      const fresh = await fetchSnapshot().catch(() => null);
      if (fresh && fresh.generatedAt && fresh.generatedAt !== previousGeneratedAt) {
        state.snapshot = fresh;
        renderAll();
        updated = true;
        break;
      }
    }

    if (updated) {
      showBanner("Court availability updated just now!", "done");
      setTimeout(hideBanner, 5000);
    } else {
      showBanner("Refresh completed in the background — click Refresh in a moment if the timestamp hasn't updated yet.", "done");
      setTimeout(hideBanner, 7000);
    }
  } catch (error) {
    showBanner(error.message || "Could not refresh court availability right now.", "error");
  } finally {
    state.refreshInFlight = false;
    els.refreshBtn.disabled = false;
    els.refreshBtn.classList.remove("is-spinning");
    els.refreshBtnLabel.textContent = apiBase ? "Refresh live" : "Refresh";
  }
}

async function init() {
  const apiBase = String(CONFIG.refreshApiUrl || "").trim();
  els.refreshBtnLabel.textContent = apiBase ? "Refresh live" : "Refresh";
  if (apiBase) {
    els.footerScheduleNote.textContent =
      "Read-only availability mirror. No member names or account details are displayed. Refreshes automatically every 3 hours or on demand via Refresh live.";
  }

  els.viewWeekBtn.addEventListener("click", () => setViewMode("week"));
  els.viewDayBtn.addEventListener("click", () => setViewMode("day"));
  els.availableOnlyToggle.addEventListener("change", (event) => {
    state.availableOnly = Boolean(event.target.checked);
    renderSchedule();
  });
  els.refreshBtn.addEventListener("click", () => triggerLiveRefresh({ automatic: false }));

  setViewMode(state.viewMode);

  try {
    state.snapshot = await fetchSnapshot();
    renderAll();

    // If an on-demand worker is connected and data is older than threshold, trigger automatically on load.
    const thresholdMins = Number(CONFIG.autoRefreshAfterMinutes || 0);
    if (apiBase && thresholdMins > 0 && !state.autoRefreshTriggered && state.snapshot?.generatedAt) {
      const ageMins = (Date.now() - Date.parse(state.snapshot.generatedAt)) / 60000;
      if (Number.isFinite(ageMins) && ageMins >= thresholdMins) {
        state.autoRefreshTriggered = true;
        triggerLiveRefresh({ automatic: true });
      }
    }
  } catch (error) {
    els.scheduleMount.innerHTML = `
      <div class="empty-state">
        <p><strong>Waiting for the first availability snapshot.</strong></p>
        <p>${escapeHtml(error.message)}</p>
      </div>
    `;
  }

  setInterval(updateFreshnessDisplay, 30000);
}

init();
