(function () {
  "use strict";
  const C = window.Core;
  const UK = "Europe/London";
  const DAY_MS = 864e5;

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  // ---------- storage (wrapped: can throw in private windows) ----------
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* ignore */ } },
  };

  const state = {
    data: null,
    view: "now",
    stations: new Set(store.get("stations", [])), // empty = all
    dayOffset: 0,
    hideAuto: store.get("hideAuto", true),
    favOnly: false,
    favs: new Set(store.get("favs", [])),
    stnTime: store.get("stnTime", false),
    favNames: store.get("favNames", {}),
    q: "",
    playing: null,
    pstatus: "",
  };

  // ---------- UK time formatting ----------
  const fTime = new Intl.DateTimeFormat("en-GB", { timeZone: UK, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const fDay = new Intl.DateTimeFormat("en-GB", { timeZone: UK, weekday: "short", day: "numeric", month: "short" });
  const fWk = new Intl.DateTimeFormat("en-GB", { timeZone: UK, weekday: "short" });
  const fDn = new Intl.DateTimeFormat("en-GB", { timeZone: UK, day: "numeric", month: "short" });
  const fLong = new Intl.DateTimeFormat("en-GB", { timeZone: UK, weekday: "long", day: "numeric", month: "long" });
  const t = (ms) => fTime.format(ms);
  const range = (o) => t(o.start) + "–" + t(o.end);
  // The station's own local time, shown beside UK time when the toggle is on and the zone is known and different.
  const stnFmt = {}, stnAbbr = {};
  function stnZone(o) {
    const st = stationById(o.station);
    return st && st.tz && st.tz !== "UTC" && st.tz !== UK ? st.tz : null;
  }
  function stnParts(o, startOnly) {
    if (!state.stnTime) return "";
    const tz = stnZone(o);
    if (!tz || C.tzOffsetMs(o.start, tz) === C.tzOffsetMs(o.start, UK)) return "";
    const f = stnFmt[tz] || (stnFmt[tz] = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }));
    const a = stnAbbr[tz] || (stnAbbr[tz] = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "short" }));
    const ab = (a.formatToParts(o.start).find((p) => p.type === "timeZoneName") || {}).value || "";
    return (startOnly ? f.format(o.start) : f.format(o.start) + "–" + f.format(o.end)) + " " + ab;
  }
  const stnSpan = (o) => { const x = stnParts(o); return x ? ` <span class="stn">(${esc(x)})</span>` : ""; };
  const stnSmall = (o, startOnly) => { const x = stnParts(o, startOnly); return x ? `<small class="stn">${esc(x)}</small>` : ""; };
  const dayKey = (ms) => { const d = C.localDate(ms, UK); return d.y * 10000 + d.m * 100 + d.d; };

  // ---------- data ----------
  let occ = [];
  const djNames = new Map();
  const fk = (s) => C.norm(s).replace(/^dj\s+/, "");          // "DJ Leon" and "Leon" are one person
  function rebuild() {
    const now = Date.now();
    occ = C.buildOccurrences(state.data, now - DAY_MS, now + 9 * DAY_MS);
    djNames.clear();
    for (const o of occ) if (o.dj && !o.auto && !djNames.has(fk(o.dj))) djNames.set(fk(o.dj), o.dj);
  }
  const visible = (o) => state.stations.size === 0 || state.stations.has(o.station);
  const favKeys = () => new Set([...state.favs].map(fk));
  const isFav = (dj) => favKeys().has(fk(dj));
  const favName = (k) => state.favNames[k] || djNames.get(k) || k;

  // ---------- header chips ----------
  function renderChips() {
    const box = $("stationChips");
    const allOn = state.stations.size === 0;
    let h = `<button class="chip" data-st="" aria-pressed="${allOn}">All stations</button>`;
    for (const s of state.data.stations) {
      h += `<button class="chip" data-st="${esc(s.id)}" aria-pressed="${state.stations.has(s.id)}">${esc(s.name)}</button>`;
    }
    box.innerHTML = h;
  }

  // ---------- On now ----------
  function renderNow() {
    const now = Date.now();
    let html = "";
    for (const st of state.data.stations) {
      if (state.stations.size && !state.stations.has(st.id)) continue;
      const mine = occ.filter((o) => o.station === st.id);
      const cur = mine.filter((o) => o.start <= now && o.end > now).sort((a, b) => a.auto - b.auto || b.start - a.start);
      const curIds = new Set(cur);
      const next = mine.filter((o) => o.start > now && !curIds.has(o)).slice(0, 3);

      html += `<article class="card"><h2>${cur.length ? '<span class="live" title="On air"></span>' : ""}${esc(st.name)}${playBtn(st)}<a href="${esc(st.site || st.url)}" target="_blank" rel="noopener">station site &#8599;</a></h2>`;
      if (!st.shows || !st.shows.length) {
        html += `<div class="meta">No schedule loaded for this station yet.</div>`;
      } else if (!cur.length) {
        html += `<div class="meta">Nothing listed for this hour.</div>`;
      } else {
        const main = cur[0];
        const pct = Math.max(0, Math.min(100, ((now - main.start) / (main.end - main.start)) * 100));
        html += `<div class="${main.auto ? "auto" : ""}"><div class="now-show">${esc(main.show)}</div>
          <div class="now-dj">${esc(main.dj)}${main.auto ? '<span class="tag">auto</span>' : (isFav(main.dj) ? '<span class="tag fav">&#9733; your DJ</span>' : "")}</div>
          <div class="meta">${range(main)}${stnSpan(main)} &middot; ends in ${untilText(main.end - now)}</div>
          <div class="bar" aria-hidden="true"><i style="width:${pct.toFixed(0)}%"></i></div></div>`;
        for (const o of cur.slice(1)) {
          html += `<div class="meta">Also listed: <b>${esc(o.show)}</b> &middot; ${esc(o.dj)} (${range(o)})</div>`;
        }
      }
      if (next.length) {
        html += `<div class="next">` + next.map((o) =>
          `<div class="${o.auto ? "auto" : ""}"><time>${t(o.start)}${stnSmall(o, true)}</time><span><b>${esc(o.show)}</b><br><span class="meta">${!o.auto && isFav(o.dj) ? "&#9733; " : ""}${esc(o.dj)}${startsDay(o.start)}</span></span></div>`).join("") + `</div>`;
      }
      html += staleNote(st);
      if (st.note) html += `<div class="note">${esc(st.note)}</div>`;
      html += `</article>`;
    }
    $("nowGrid").innerHTML = html || `<div class="empty">No stations selected.</div>`;
  }
  function startsDay(ms) {
    return dayKey(ms) === dayKey(Date.now()) ? "" : " &middot; " + fWk.format(ms);
  }
  function untilText(ms) {
    const m = Math.max(1, Math.round(ms / 60000));
    if (m < 60) return m + " min";
    const h = Math.floor(m / 60), r = m % 60;
    return h + "h" + (r ? " " + r + "m" : "");
  }

  // ---------- Day ----------
  function renderDayPicker() {
    const base = Date.now();
    let h = "";
    for (let i = 0; i < 7; i++) {
      const ms = base + i * DAY_MS;
      h += `<button class="day" data-off="${i}" aria-pressed="${state.dayOffset === i}"><b>${i === 0 ? "Today" : fWk.format(ms)}</b>${fDn.format(ms)}</button>`;
    }
    $("dayPicker").innerHTML = h;
    $("hideAuto").setAttribute("aria-pressed", String(state.hideAuto));
  }
  function slotHtml(o, opts) {
    const now = Date.now();
    const cls = ["slot"];
    if (o.start <= now && o.end > now) cls.push("cur");
    else if (o.end <= now) cls.push("past");
    if (o.auto) cls.push("auto");
    const star = (o.auto || !o.dj) ? "" :
      `<button class="star" data-dj="${esc(o.dj)}" aria-pressed="${isFav(o.dj)}" aria-label="Follow ${esc(o.dj)}" title="Follow this DJ">${isFav(o.dj) ? "&#9733;" : "&#9734;"}</button>`;
    return `<div class="${cls.join(" ")}"><time>${range(o)}${stnSmall(o)}</time><div class="who"><div class="t">${esc(o.show)}</div><div class="d">${esc(o.dj)}${opts && opts.station ? (o.dj ? ' <span class="meta">&middot; ' : '<span class="meta">') + esc(o.stationName) + "</span>" : ""}</div></div>${star}</div>`;
  }
  function renderDay() {
    renderDayPicker();
    const target = dayKey(Date.now() + state.dayOffset * DAY_MS);
    let html = "";
    for (const st of state.data.stations) {
      if (state.stations.size && !state.stations.has(st.id)) continue;
      const list = occ.filter((o) => o.station === st.id && dayKey(o.start) === target && !(state.hideAuto && o.auto));
      html += `<section class="card"><h2>${esc(st.name)}${playBtn(st)}</h2>` + staleNote(st);
      if (!st.shows || !st.shows.length) html += `<div class="meta">No schedule loaded for this station yet.</div>`;
      else if (!list.length) html += `<div class="meta">Nothing listed${state.hideAuto ? " (Auto DJ hidden)" : ""}.</div>`;
      else html += list.map((o) => slotHtml(o)).join("");
      html += `</section>`;
    }
    $("dayCols").innerHTML = html || `<div class="empty">No stations selected.</div>`;
  }

  // ---------- Find ----------
  function renderFind() {
    $("favOnly").setAttribute("aria-pressed", String(state.favOnly));
    $("hideAuto2").setAttribute("aria-pressed", String(state.hideAuto));
    const box = $("results");
    const q = state.q.trim();
    if (!q && !state.favOnly) {
      box.innerHTML = `<div class="empty">Type a DJ or show name to see when they are next on air in the coming week.<br>Tap &#9734; beside a DJ to follow them, then use <b>Favourites only</b>.</div>`;
      return;
    }
    if (state.favOnly && !state.favs.size) {
      box.innerHTML = `<div class="empty">No favourites yet. Tap &#9734; beside a DJ in the Day or Find views.</div>`;
      return;
    }
    const now = Date.now();
    const end = now + 7 * DAY_MS;
    const res = occ.filter((o) => o.end > now && o.start < end && visible(o) &&
      !(state.hideAuto && o.auto) && (!state.favOnly || isFav(o.dj)) && C.matches(o, q));
    if (!res.length) { box.innerHTML = `<div class="empty">No shows found in the next 7 days.</div>`; return; }
    const shown = res.slice(0, 200);
    let html = `<div class="res">`, lastKey = null;
    for (const o of shown) {
      const k = dayKey(o.start);
      if (k !== lastKey) { html += `<h3>${k === dayKey(now) ? "Today" : fLong.format(o.start)}</h3>`; lastKey = k; }
      html += slotHtml(o, { station: true });
    }
    html += `</div>`;
    if (res.length > shown.length) html += `<div class="empty">Showing the first ${shown.length} of ${res.length}. Narrow your search.</div>`;
    box.innerHTML = html;
  }

  // ---------- My DJs ----------
  function dayLabel(ms) {
    const k = dayKey(ms), today = dayKey(Date.now());
    if (k === today) return "Today";
    if (k === dayKey(Date.now() + DAY_MS)) return "Tomorrow";
    return fWk.format(ms) + " " + fDn.format(ms);
  }
  function favStatus(now) {
    const out = [];
    for (const key of favKeys()) {
      const list = occ.filter((o) => !o.auto && o.dj && fk(o.dj) === key && o.end > now && visible(o)).sort((a, b) => a.start - b.start);
      const lives = list.filter((o) => o.start <= now);
      const upcoming = list.filter((o) => o.start > now);
      out.push({ key, name: favName(key), lives, upcoming });
    }
    out.sort((a, b) => (b.lives.length > 0) - (a.lives.length > 0)
      || ((a.upcoming[0] ? a.upcoming[0].start : Infinity) - (b.upcoming[0] ? b.upcoming[0].start : Infinity)) || 0
      || a.name.localeCompare(b.name));
    return out;
  }
  function renderMy() {
    const box = $("myDjs");
    const now = Date.now();
    const list = favStatus(now);
    if (!list.length) {
      box.innerHTML = `<div class="empty"><b>No DJs followed yet.</b><br>Tap &#9734; beside a DJ&#8217;s name in the Day or Find views to follow them.<br>This page then shows who&#8217;s on air now and when each is next on.<br><button class="chip" data-goto="find">Find a DJ</button></div>`;
      return;
    }
    const onAir = list.filter((x) => x.lives.length).length;
    let html = `<p class="mysum">Following <b>${list.length}</b> DJ${list.length === 1 ? "" : "s"} &middot; <b>${onAir}</b> on air now</p><div class="grid">`;
    for (const d of list) {
      const idle = !d.lives.length && !d.upcoming.length;
      html += `<article class="card dj${idle ? " muted-card" : ""}"><h2>${d.lives.length ? '<span class="live" title="On air"></span>' : ""}${esc(d.name)}` +
        `<button class="star" data-dj="${esc(d.name)}" aria-pressed="true" aria-label="Unfollow ${esc(d.name)}" title="Unfollow">&#9733;</button></h2>`;
      for (const o of d.lives) {
        const st = stationById(o.station);
        const pct = Math.max(0, Math.min(100, ((now - o.start) / (o.end - o.start)) * 100));
        html += `<div class="live-row"><div><div class="now-show">${esc(o.show)}</div>` +
          `<div class="meta">${esc(o.stationName)} &middot; ${range(o)}${stnSpan(o)} &middot; ends in ${untilText(o.end - now)}</div></div>${st ? playBtn(st) : ""}</div>` +
          `<div class="bar" aria-hidden="true"><i style="width:${pct.toFixed(0)}%"></i></div>`;
      }
      if (d.upcoming.length) {
        html += `<div class="sub">${d.lives.length ? "Then" : "Next on"}</div>` + d.upcoming.slice(0, 4).map((o) =>
          `<div class="slot"><time>${esc(dayLabel(o.start))}<br>${range(o)}${stnSmall(o)}</time><div class="who"><div class="t">${esc(o.show)}</div><div class="d meta">${esc(o.stationName)}</div></div></div>`).join("");
      } else if (!d.lives.length) {
        html += `<div class="meta">Not scheduled in the next 9 days${state.stations.size ? " on the selected stations" : ""}.</div>`;
      }
      html += `</article>`;
    }
    box.innerHTML = html + `</div>`;
  }
  function updateBadge() {
    const n = favStatus(Date.now()).filter((x) => x.lives.length).length;
    const b = $("myBadge"), tab = $("tab-my");
    if (!b) return;
    b.textContent = n; b.hidden = !n;
    tab.setAttribute("aria-label", n ? "My DJs, " + n + " on air now" : "My DJs");
  }

  // ---------- stale-schedule warnings ----------
  const STALE_MS = 60 * 36e5;           // 2.5 days: the scraper runs daily, so older than this means it has stopped working
  const fWhen = (ms) => fDay.format(ms) + " " + t(ms);
  function staleInfo(st) {
    if (!st.shows || !st.shows.length) return null;          // already shows "No schedule loaded"
    const ts = Date.parse(st.updated || (state.data && state.data.generated) || "");
    const when = ts ? " Last good copy: " + fWhen(ts) + "." : "";
    if (st.error) return "The last refresh of this schedule failed, so it may be out of date." + when;
    if (ts && Date.now() - ts > STALE_MS) return "This schedule hasn\u2019t been refreshed for a few days and may be out of date." + when;
    return null;
  }
  const staleNote = (st) => { const m = staleInfo(st); return m ? `<div class="note warn">&#9888; ${esc(m)}</div>` : ""; };
  function renderStale() {
    const bar = $("staleBar");
    const bad = state.data.stations.filter((s) => staleInfo(s));
    bar.hidden = !bad.length;
    if (bad.length) bar.innerHTML = `&#9888; <b>Possibly out of date:</b> ${bad.map((s) => esc(s.name)).join(", ")}. Check the station&#8217;s own page for the latest times.`;
  }

  // ---------- footer ----------
  function renderFoot() {
    const gen = state.data.generated ? new Date(state.data.generated) : null;
    const when = gen && !isNaN(gen) ? fDay.format(gen) + " " + t(gen.getTime()) : "unknown";
    const seed = state.data.source === "seed" ? " This is the starter copy; run the scraper to refresh it." : "";
    $("foot").innerHTML = `All times are UK time (GMT/BST), converted from each station's own time zone. Schedules last updated ${esc(when)}.${esc(seed)} ` +
      `Shows can change at short notice, so check the station's own page too. "Station time" also shows each station's own local time where it is known.`;
  }

  // ---------- live audio ----------
  const audio = new Audio();
  audio.preload = "none";
  // Volume: saved between visits. iPhones/iPads ignore audio.volume (hardware buttons only), so hide the slider there.
  let volume = Number(store.get("volume", 1));
  if (!(volume >= 0 && volume <= 1)) volume = 1;
  audio.volume = volume;
  const canVolume = (() => { try { audio.volume = 0.5; const ok = audio.volume === 0.5; audio.volume = volume; return ok; } catch (e) { return false; } })();
  let draggingVol = false;
  let tryList = [], tryIdx = 0;
  const fresh = (u) => u.replace(/([?&](?:t|nocache)=)\d+/, "$1" + Date.now()); // cache-busters

  function stationById(id) { return state.data.stations.find((s) => s.id === id); }
  function playBtn(st) {
    if (!st.streams || !st.streams.length) return "";
    const on = state.playing === st.id;
    return ` <button class="play" data-play="${esc(st.id)}" aria-pressed="${on}" aria-label="${on ? "Stop" : "Play"} ${esc(st.name)}" title="${on ? "Stop" : "Listen live"}">${on ? "&#9632;" : "&#9654;"}</button>`;
  }
  function loadStream() {
    audio.src = fresh(tryList[tryIdx]);
    const p = audio.play();
    if (p && p.catch) p.catch(() => {}); // failures arrive via the "error" event
  }
  function startPlay(id) {
    const st = stationById(id);
    if (!st || !st.streams || !st.streams.length) return;
    state.playing = id; state.pstatus = "Connecting…";
    tryList = st.streams; tryIdx = 0;
    loadStream(); render();
  }
  function stopPlay() {
    state.playing = null;
    audio.pause(); audio.removeAttribute("src"); audio.load();
    render();
  }
  function togglePlay(id) { state.playing === id ? stopPlay() : startPlay(id); }

  audio.addEventListener("error", () => {
    if (!state.playing) return;
    if (tryIdx + 1 < tryList.length) { tryIdx++; loadStream(); return; }
    state.pstatus = "fail"; renderPlayer();
  });
  audio.addEventListener("playing", () => { if (state.playing) { state.pstatus = "Playing live"; renderPlayer(); } });
  audio.addEventListener("waiting", () => { if (state.playing) { state.pstatus = "Buffering…"; renderPlayer(); } });

  function renderPlayer() {
    const box = $("player");
    if (!box) return;
    if (draggingVol && state.playing) return; // don't rebuild the slider while it's being dragged
    if (!state.playing || !state.data) {
      box.hidden = true; document.body.classList.remove("has-player"); return;
    }
    const st = stationById(state.playing);
    const now = Date.now();
    const live = occ.filter((o) => o.station === st.id && o.start <= now && o.end > now).sort((a, b) => a.auto - b.auto || b.start - a.start)[0];
    const onAir = live ? live.show + (live.dj && !live.auto ? " · " + live.dj : "") : "";
    let status;
    if (state.pstatus === "fail") {
      const direct = fresh(tryList[tryList.length - 1]);
      status = `Couldn't play this stream here. <a href="${esc(direct)}" target="_blank" rel="noopener">Open it directly &#8599;</a>`;
    } else {
      status = (state.pstatus === "Playing live" ? '<span class="eq">&#9679;</span> ' : "") + esc(state.pstatus || "") + (onAir ? " &middot; " + esc(onAir) : "");
    }
    box.innerHTML = `<button class="play" id="stopBtn" aria-pressed="true" aria-label="Stop" title="Stop">&#9632;</button><div class="pinfo"><b>${esc(st.name)}</b><span class="meta">${status}</span></div>` +
      (canVolume ? `<label class="vol" title="Volume"><span aria-hidden="true">${volume === 0 ? "&#128263;" : "&#128265;"}</span><input type="range" id="vol" min="0" max="100" step="1" value="${Math.round(volume * 100)}" aria-label="Volume"></label>` : "");
    box.hidden = false; document.body.classList.add("has-player");
    if ("mediaSession" in navigator && window.MediaMetadata) {
      try {
        navigator.mediaSession.metadata = new MediaMetadata({ title: live ? live.show : "Live", artist: st.name });
        navigator.mediaSession.setActionHandler("pause", stopPlay);
        navigator.mediaSession.setActionHandler("stop", stopPlay);
      } catch (e) { /* not supported */ }
    }
  }

  // ---------- render ----------
  function render() {
    if (!state.data) return;
    $("clock").textContent = fDay.format(Date.now()) + " · " + t(Date.now()) + " UK";
    if (state.view === "now") renderNow();
    else if (state.view === "day") renderDay();
    else if (state.view === "my") renderMy();
    else renderFind();
    updateBadge();
    renderStale();
    $("stnToggle").setAttribute("aria-pressed", String(state.stnTime));
    renderPlayer();
  }
  function setView(v) {
    state.view = v;
    document.querySelectorAll(".view").forEach((el) => el.classList.toggle("active", el.id === "view-" + v));
    document.querySelectorAll("nav.tabs button").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.view === v)));
    render();
  }

  // ---------- events ----------
  document.addEventListener("input", (e) => {
    if (e.target.id !== "vol") return;
    volume = e.target.value / 100;
    audio.volume = volume;
    store.set("volume", volume);
    const ic = e.target.previousElementSibling;
    if (ic) ic.innerHTML = volume === 0 ? "&#128263;" : "&#128265;";
  });
  document.addEventListener("pointerdown", (e) => { if (e.target.id === "vol") draggingVol = true; });
  document.addEventListener("pointerup", () => { draggingVol = false; });
  document.addEventListener("pointercancel", () => { draggingVol = false; });
  document.addEventListener("change", (e) => { if (e.target.id === "vol") draggingVol = false; });
  document.addEventListener("click", (e) => {
    const pb = e.target.closest("[data-play]");
    if (pb) return togglePlay(pb.dataset.play);
    if (e.target.closest("#stopBtn")) return stopPlay();
    const tab = e.target.closest("nav.tabs button");
    if (tab) return setView(tab.dataset.view);
    if (e.target.closest("#stnToggle")) { state.stnTime = !state.stnTime; store.set("stnTime", state.stnTime); return render(); }
    const go = e.target.closest("[data-goto]");
    if (go) return setView(go.dataset.goto);

    const chip = e.target.closest("#stationChips .chip");
    if (chip) {
      const id = chip.dataset.st;
      if (!id) state.stations.clear();
      else if (state.stations.has(id)) state.stations.delete(id);
      else state.stations.add(id);
      store.set("stations", [...state.stations]);
      renderChips(); return render();
    }
    const day = e.target.closest(".day");
    if (day) { state.dayOffset = +day.dataset.off; return render(); }

    const star = e.target.closest(".star");
    if (star) {
      const k = fk(star.dataset.dj);
      const stored = [...state.favs].filter((f) => fk(f) === k);
      if (stored.length) { stored.forEach((f) => state.favs.delete(f)); }
      else { state.favs.add(k); state.favNames[k] = star.dataset.dj; store.set("favNames", state.favNames); }
      store.set("favs", [...state.favs]);
      return render();
    }
    if (e.target.closest("#hideAuto") || e.target.closest("#hideAuto2")) {
      state.hideAuto = !state.hideAuto; store.set("hideAuto", state.hideAuto); return render();
    }
    if (e.target.closest("#favOnly")) { state.favOnly = !state.favOnly; return render(); }
  });
  $("q").addEventListener("input", (e) => { state.q = e.target.value; renderFind(); });

  function sizeHeader() { document.documentElement.style.setProperty("--hh", $("hdr").offsetHeight + "px"); }
  window.addEventListener("resize", sizeHeader);

  // ---------- boot ----------
  async function load() {
    let data = null;
    try {
      const r = await fetch("schedule.json", { cache: "no-cache" });
      if (r.ok) data = await r.json();
    } catch (e) { /* offline or opened as a local file */ }
    if (!data) data = window.SCHEDULE_SEED;
    return data;
  }

  load().then((data) => {
    state.data = data;
    // Stations in alphabetical order (ignoring punctuation and case), whatever order the data arrives in.
    data.stations.sort((a, b) => a.name.localeCompare(b.name, "en-GB", { sensitivity: "base", ignorePunctuation: true }));
    renderChips(); renderFoot(); rebuild(); sizeHeader(); render();
    setInterval(() => { rebuild(); render(); }, 30000);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) { rebuild(); render(); } });
  });

  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
})();
