// ===================== Panel Rudego (v3) =====================
document.querySelectorAll(".lg").forEach(x => x.append(logoEl()));
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});

const P = { tab: "day", mode: "day", day: todayStr(0), services: [], week: {}, overrides: {}, holidays: {}, set: null, priv: null, lastNew: null, more: null, csort: "recent" };
const HORIZON = 120;
const ACTIVE = ["active", "done"];
const errMsg = t => el("div", { class: "msg err" }, t);

// ================= logowanie =================
async function boot() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return showLogin();
  const { data: admin } = await sb.rpc("is_admin");
  if (!admin) { await sb.auth.signOut(); return showLogin("To konto nie ma dostępu do panelu."); }
  $("#who").textContent = session.user.email;
  $("#login").classList.add("hidden"); $("#app").classList.remove("hidden");
  await reloadAll();
  P.lastNew = localStorage.getItem("rudy_lastnew") || new Date().toISOString();
  renderTab(); checkNew();
}
async function reloadAll() {
  const [, sch, set, priv] = await Promise.all([
    loadServices(), loadSchedule(addDays(todayStr(0), -7), todayStr(HORIZON)), loadSettings(),
    sb.from("private_settings").select("*").eq("id", 1).maybeSingle()]);
  Object.assign(P, sch); P.set = set; P.priv = priv.data || { address: "" };
}
function showLogin(msg) {
  $("#app").classList.add("hidden"); $("#login").classList.remove("hidden");
  if (msg) $("#loginMsg").replaceChildren(errMsg(msg));
}
$("#loginForm").addEventListener("submit", async e => {
  e.preventDefault();
  const { error } = await sb.auth.signInWithPassword({ email: $("#email").value.trim(), password: $("#pass").value });
  if (error) return $("#loginMsg").replaceChildren(errMsg("Zły e-mail albo hasło."));
  boot();
});
$("#refreshBtn").onclick = async () => { await reloadAll(); renderTab(); toast("Odświeżono"); };
async function loadServices() { const { data } = await sb.from("services").select("*").order("sort").order("id"); P.services = data || []; }

document.querySelectorAll(".tab").forEach(t => t.onclick = () => { P.tab = t.dataset.tab; if (P.tab === "more") P.more = null; renderTab(); window.scrollTo({ top: 0 }); });
function renderTab() {
  document.querySelectorAll(".tab").forEach(x => x.classList.toggle("sel", x.dataset.tab === P.tab));
  ["day", "list", "sched", "clients", "more"].forEach(n => $("#tab-" + n).classList.toggle("hidden", n !== P.tab));
  $("#fab").classList.toggle("hidden", !["day", "list"].includes(P.tab));
  ({ day: renderDay, list: renderList, sched: renderSched, clients: renderClients, more: renderMore })[P.tab]();
}

// ================= dane wizyt =================
async function fetchBookings(fromDay, toDayExcl, statuses) {
  let q = sb.from("bookings").select("*")
    .gte("starts_at", warsawDate(fromDay, 0).toISOString()).lt("starts_at", warsawDate(toDayExcl, 0).toISOString()).order("starts_at");
  if (statuses) q = q.in("status", statuses);
  const { data, error } = await q;
  if (error) throw error;
  return data;
}
async function fetchAllBookings() {
  const out = []; let from = 0;
  for (;;) {
    const { data, error } = await sb.from("bookings").select("*").order("starts_at").range(from, from + 999);
    if (error) throw error; out.push(...data); if (data.length < 1000) return out; from += 1000;
  }
}
const durMin = b => Math.round((new Date(b.ends_at) - new Date(b.starts_at)) / 60000);
const statusLabel = b => ({ active: null, done: "zrobione", noshow: "nie przyszedł", cancelled: b.cancelled_by === "client" ? "odwołał klient" : "anulowana" })[b.status];
const money = b => Number(b.status === "done" && b.paid_pln != null ? b.paid_pln : b.price_pln || 0);

// ================= karta wizyty =================
async function bookingSheet(b) {
  const tel = digits(b.client_contact);
  const past = new Date(b.starts_at) < Date.now() + 30 * 60000;
  let hist = [];
  if (b.client_key) { const r = await sb.from("bookings").select("status").eq("client_key", b.client_key); hist = r.data || []; }
  const visits = hist.filter(x => x.status === "done").length, noshows = hist.filter(x => x.status === "noshow").length;
  const when = fmtDayLong(dayKeyOf(b.starts_at)) + ", " + fmtTime(b.starts_at);
  const remind = `Cześć ${b.client_name}! Przypominam o wizycie ${dayKeyOf(b.starts_at) === todayStr(1) ? "jutro" : fmtDayLong(dayKeyOf(b.starts_at))} o ${fmtTime(b.starts_at)}${P.priv?.address ? ", " + P.priv.address : ""}. Do zobaczenia, Rudy ✂️`;
  const close = openSheet(b.client_name,
    el("div", { class: "summary", style: "margin-top:0" },
      el("div", {}, el("span", {}, "Usługa"), el("b", {}, b.service_name)),
      el("div", {}, el("span", {}, "Kiedy"), el("b", {}, when + "–" + fmtTime(b.ends_at))),
      el("div", {}, el("span", {}, "Cena"), el("b", {}, zl(b.price_pln || 0) + (b.status === "done" && b.paid_pln != null ? ` (zapłacił ${zl(b.paid_pln)})` : ""))),
      b.client_contact ? el("div", {}, el("span", {}, "Telefon"), el("b", {}, fmtPhone(b.client_contact))) : null,
      b.client_key ? el("div", {}, el("span", {}, "Klient"), el("b", {}, `${visits} wizyt` + (noshows ? ` · ${noshows}× nie przyszedł` : ""))) : null,
      b.note ? el("div", {}, el("span", {}, "Uwagi klienta"), el("b", {}, b.note)) : null,
      b.barber_note ? el("div", {}, el("span", {}, "Twoja notatka"), el("b", {}, b.barber_note)) : null,
      b.cancel_code ? el("div", {}, el("span", {}, "Kod"), el("b", {}, b.cancel_code)) : null,
      statusLabel(b) ? el("div", {}, el("span", {}, "Status"), el("b", { style: "color:var(--o2)" }, statusLabel(b) + (b.cancel_reason ? ` („${b.cancel_reason}”)` : ""))) : null),
    tel.length >= 9 ? el("div", { class: "row2" },
      el("a", { class: "btn", href: "tel:" + tel, style: "text-decoration:none" }, "📞 Zadzwoń"),
      el("a", { class: "btn ghost", href: smsHref(tel, b.status === "active" ? remind : ""), style: "text-decoration:none" }, b.status === "active" ? "💬 Przypomnij" : "💬 SMS")) : null,
    b.status === "active" && past ? el("div", { class: "row2" },
      el("button", { class: "btn", onclick: () => { close(); doneSheet(b); } }, "✓ Zrobione"),
      el("button", { class: "btn danger", style: "margin-top:12px", onclick: () => setStatus(b, "noshow", close) }, "Nie przyszedł")) : null,
    b.status !== "cancelled" ? el("button", { class: "btn ghost", onclick: () => { close(); editSheet(b); } }, "✏️ Edytuj wizytę") : null,
    b.client_key ? el("button", { class: "btn ghost", onclick: () => { close(); clientSheet(b.client_key); } }, "👤 Karta klienta") : null,
    b.status === "active" ? armedBtn("Anuluj wizytę", async () => {
      const { error } = await sb.from("bookings").update({ status: "cancelled", cancelled_by: "barber", cancelled_at: new Date().toISOString() }).eq("id", b.id);
      if (error) return toast("Nie udało się anulować", false);
      close(); toast("Anulowano, termin znów wolny"); renderTab();
    }) : null,
    b.status !== "active" && b.status !== "cancelled" ? el("button", { class: "btn ghost", onclick: () => setStatus(b, "active", close) }, "↺ Cofnij status") : null);
}
function armedBtn(label, fn) {
  let armed = false;
  const btn = el("button", { class: "btn danger", style: "width:100%;padding:15px;margin-top:10px" }, label);
  btn.onclick = async () => {
    if (!armed) { armed = true; btn.textContent = "Na pewno? Kliknij jeszcze raz"; btn.style.background = "rgba(255,107,107,.12)"; return; }
    btn.disabled = true; await fn(); btn.disabled = false;
  };
  return btn;
}
async function setStatus(b, status, close) {
  const patch = { status, done_at: status === "done" ? new Date().toISOString() : null };
  const { error } = await sb.from("bookings").update(patch).eq("id", b.id);
  if (error) return toast(error.code === "23P01" ? "Ten czas jest już zajęty" : "Nie udało się", false);
  close?.(); toast(status === "noshow" ? "Zapisano nieobecność" : "Zapisano"); renderTab();
}
function doneSheet(b) {
  const paid = el("input", { type: "number", min: 0, step: 1, value: Number(b.price_pln || 0), inputmode: "decimal" });
  const note = el("textarea", { rows: 2, maxlength: 300, placeholder: "np. 3 na bokach, góra nożyczkami" }, b.barber_note || "");
  const save = el("button", { class: "btn" }, "Zapisz jako zrobione");
  const close = openSheet("Zrobione ✓", el("p", { class: "muted", style: "margin-top:0" }, b.client_name + " · " + b.service_name),
    el("label", {}, "Ile zapłacił (z napiwkiem)"), paid, el("label", {}, "Notatka na następny raz"), note, save);
  save.onclick = async () => {
    const { error } = await sb.from("bookings").update({ status: "done", paid_pln: +paid.value || 0, barber_note: note.value.trim() || null, done_at: new Date().toISOString() }).eq("id", b.id);
    if (error) return toast("Nie udało się", false);
    close(); toast("Zapisano 💈"); renderTab();
  };
}
function editSheet(b) {
  const day = el("input", { type: "date", value: dayKeyOf(b.starts_at) });
  const time = el("input", { type: "time", value: fmtTime(b.starts_at), step: 300 });
  const dur = el("input", { type: "number", min: 5, step: 5, value: durMin(b) });
  const name = el("input", { value: b.client_name, maxlength: 60 });
  const tel = el("input", { value: b.client_contact || "", type: "tel", maxlength: 20 });
  const svc = el("input", { value: b.service_name, maxlength: 120 });
  const price = el("input", { type: "number", min: 0, step: 1, value: Number(b.price_pln || 0) });
  const note = el("textarea", { rows: 2, maxlength: 300 }, b.barber_note || "");
  const msg = el("div"), save = el("button", { class: "btn" }, "Zapisz zmiany");
  const close = openSheet("Edycja wizyty",
    el("div", { class: "row2", style: "gap:10px" }, el("div", {}, el("label", {}, "Dzień"), day), el("div", {}, el("label", {}, "Godzina"), time)),
    el("div", { class: "row2", style: "gap:10px" }, el("div", {}, el("label", {}, "Czas (min)"), dur), el("div", {}, el("label", {}, "Cena (zł)"), price)),
    el("label", {}, "Usługa"), svc, el("label", {}, "Imię"), name, el("label", {}, "Telefon"), tel, el("label", {}, "Twoja notatka"), note, save, msg);
  save.onclick = async () => {
    const start = warsawDate(day.value, toMin(time.value));
    const { error } = await sb.from("bookings").update({
      starts_at: start.toISOString(), ends_at: new Date(start.getTime() + (+dur.value || 30) * 60000).toISOString(),
      client_name: name.value.trim() || b.client_name, client_contact: tel.value.trim(), client_key: phoneKey(tel.value) || null,
      service_name: svc.value.trim() || b.service_name, price_pln: +price.value || 0, barber_note: note.value.trim() || null
    }).eq("id", b.id);
    if (error) return msg.replaceChildren(errMsg(error.code === "23P01" ? "Ten czas nachodzi na inną wizytę." : "Nie udało się zapisać."));
    close(); toast("Zapisano"); P.day = day.value; renderTab();
  };
}

// ================= DZIEŃ / TYDZIEŃ =================
document.querySelectorAll("#tab-day .seg button").forEach(b => b.onclick = () => {
  P.mode = b.dataset.mode; document.querySelectorAll("#tab-day .seg button").forEach(x => x.classList.toggle("sel", x === b)); renderDay();
});
$("#prevDay").onclick = () => { P.day = addDays(P.day, P.mode === "week" ? -7 : -1); renderDay(); };
$("#nextDay").onclick = () => { P.day = addDays(P.day, P.mode === "week" ? 7 : 1); renderDay(); };
$("#dayLbl").onclick = () => { P.day = todayStr(0); renderDay(); };
const PX = 1.15;
const weekStart = d => addDays(d, -((dayOfWeek(d) + 6) % 7));

function renderDay() { return P.mode === "week" ? renderWeek() : renderOneDay(); }
async function renderOneDay() {
  const day = P.day, t0 = todayStr(0);
  const rel = day === t0 ? "Dziś" : day === todayStr(1) ? "Jutro" : day === todayStr(-1) ? "Wczoraj" : WD_LONG[dayOfWeek(day)];
  const [, mo, d] = day.split("-");
  $("#dayLbl").replaceChildren(el("b", {}, rel.toUpperCase()), el("small", {}, `${+d} ${MON_SHORT[+mo - 1]} · ${WD_LONG[dayOfWeek(day)].toLowerCase()}` + (P.holidays[day] ? " · " + P.holidays[day] : "")));
  const tl = $("#timeline");
  if (!tl.childElementCount) tl.replaceChildren(el("div", { class: "empty" }, el("span", { class: "spin" })));
  let list, wait;
  try { [list, wait] = await Promise.all([fetchBookings(day, addDays(day, 1), ["active", "done", "noshow"]), sb.from("waitlist").select("*").eq("day", day)]); }
  catch { return tl.replaceChildren(errMsg("Nie udało się wczytać wizyt.")); }
  if (P.day !== day || P.mode !== "day") return;
  const live = list.filter(b => ACTIVE.includes(b.status));
  const blocks = blocksFor(day, P.week, P.overrides);
  const work = blocks.reduce((a, b) => a + toMin(b.e) - toMin(b.s), 0);
  const booked = live.reduce((a, b) => a + durMin(b), 0), free = Math.max(0, work - booked);
  $("#stats").replaceChildren(
    el("div", { class: "stat" }, el("small", {}, "Wizyty"), el("b", {}, live.length)),
    el("div", { class: "stat hl" }, el("small", {}, "Zarobek"), el("b", {}, zl(live.reduce((a, b) => a + money(b), 0)))),
    el("div", { class: "stat" }, el("small", {}, "Wolne"), el("b", {}, free >= 60 ? `${Math.floor(free / 60)} h${free % 60 ? " " + (free % 60) : ""}` : `${free} min`)));
  const extra = [];
  const w = wait.data || [];
  if (w.length) extra.push(el("button", { class: "quick", onclick: () => waitlistSheet(day, w) }, el("div", { class: "ic" }, "🔔"),
    el("div", {}, el("b", {}, `Lista oczekujących: ${w.length}`), el("small", {}, w.map(x => x.client_name).join(", ")))));
  const nowM = minutesOf(Date.now());
  if (day === t0 && blocks.some(b => toMin(b.e) > nowM + 15)) extra.push(el("button", { class: "btn sm ghost", style: "margin-bottom:14px", onclick: () => finishEarly(blocks, nowM) }, "🏁 Kończę dziś wcześniej"));
  $("#dayExtra").replaceChildren(...extra);

  if (!blocks.length && !list.length) {
    return tl.replaceChildren(el("div", { class: "card off" }, el("div", { class: "big" }, P.holidays[day] ? P.holidays[day].toUpperCase() : "DZIEŃ WOLNY"),
      el("p", {}, "Tego dnia nie przyjmujesz rezerwacji."),
      el("button", { class: "btn sm ghost", onclick: () => overrideSheet(day) }, "Ustaw godziny na ten dzień")));
  }
  const mins = [...blocks.flatMap(b => [toMin(b.s), toMin(b.e)]), ...list.flatMap(b => { const s = minutesOf(b.starts_at); return [s, s + durMin(b)]; })];
  const start = Math.floor(Math.min(...mins) / 60) * 60, end = Math.min(1440, Math.ceil(Math.max(...mins) / 60) * 60);
  const y = m => (m - start) * PX;
  const box = el("div", { class: "tl", style: `height:${(end - start) * PX}px` });
  for (let h = start; h <= end; h += 60) box.append(el("div", { class: "gl", style: `top:${y(h)}px` }), el("div", { class: "hr", style: `top:${y(h)}px` }, h >= 1440 ? "24:00" : fmtMin(h)));
  blocks.forEach((b, i) => {
    const s = toMin(b.s), e = toMin(b.e);
    const slot = el("div", { class: "work", style: `top:${y(s)}px;height:${(e - s) * PX}px;cursor:copy`, title: "Kliknij, żeby dodać wizytę" });
    slot.onclick = ev => { const r = slot.getBoundingClientRect(); const m = s + Math.round((ev.clientY - r.top) / PX / 15) * 15; addSheet(day, fmtMin(Math.min(m, e - 15))); };
    box.append(slot);
    const nx = blocks[i + 1];
    if (nx && toMin(nx.s) > e) box.append(el("div", { class: "brk", style: `top:${y(e)}px;height:${(toMin(nx.s) - e) * PX}px` }, toMin(nx.s) - e >= 25 ? "przerwa" : ""));
  });
  list.forEach(b => {
    const s = minutesOf(b.starts_at), dur = durMin(b);
    box.append(el("button", { class: "ev" + (b.cancel_code ? "" : " manual"), style: `top:${y(s) + 2}px;height:${Math.max(dur * PX - 4, 26)}px;${b.status === "noshow" ? "opacity:.45;" : ""}${b.status === "done" ? "filter:saturate(.5);" : ""}`, onclick: () => bookingSheet(b) },
      el("b", {}, (b.status === "done" ? "✓ " : b.status === "noshow" ? "✗ " : "") + b.client_name), dur >= 30 ? el("small", {}, `${fmtTime(b.starts_at)}–${fmtTime(b.ends_at)} · ${b.service_name}`) : null));
  });
  if (day === t0 && nowM >= start && nowM <= end) box.append(el("div", { class: "now", style: `top:${y(nowM)}px` }));
  tl.replaceChildren(box, el("p", { class: "muted", style: "font-size:12px;text-align:center" }, "Kliknij wolne miejsce na osi, żeby dodać wizytę w tej godzinie."));
}
async function renderWeek() {
  const ws = weekStart(P.day), we = addDays(ws, 7);
  const [, m1, d1] = ws.split("-"), [, m2, d2] = addDays(ws, 6).split("-");
  $("#dayLbl").replaceChildren(el("b", {}, ws === weekStart(todayStr(0)) ? "TEN TYDZIEŃ" : "TYDZIEŃ"), el("small", {}, `${+d1} ${MON_SHORT[+m1 - 1]} – ${+d2} ${MON_SHORT[+m2 - 1]}`));
  $("#dayExtra").replaceChildren();
  let list; try { list = await fetchBookings(ws, we, ACTIVE); } catch { return $("#timeline").replaceChildren(errMsg("Nie udało się wczytać.")); }
  if (P.mode !== "week") return;
  $("#stats").replaceChildren(
    el("div", { class: "stat" }, el("small", {}, "Wizyty"), el("b", {}, list.length)),
    el("div", { class: "stat hl" }, el("small", {}, "Zarobek"), el("b", {}, zl(list.reduce((a, b) => a + money(b), 0)))),
    el("div", { class: "stat" }, el("small", {}, "Czas pracy"), el("b", {}, Math.round(list.reduce((a, b) => a + durMin(b), 0) / 60) + " h")));
  const rows = [];
  for (let i = 0; i < 7; i++) {
    const d = addDays(ws, i), l = list.filter(b => dayKeyOf(b.starts_at) === d), bl = blocksFor(d, P.week, P.overrides);
    rows.push(el("div", { class: "wrow", onclick: () => { P.day = d; P.mode = "day"; document.querySelectorAll("#tab-day .seg button").forEach(x => x.classList.toggle("sel", x.dataset.mode === "day")); renderDay(); } },
      el("div", { class: "d", style: "width:46px;text-align:center" }, el("small", { class: "muted", style: "font-size:11px;text-transform:uppercase" }, WD_SHORT[dayOfWeek(d)]), el("b", { style: "display:block;font-family:var(--head);font-size:26px;font-weight:400" }, +d.slice(8))),
      el("div", { style: "flex:1" }, el("small", { class: "muted" }, P.holidays[d] && !bl.length ? P.holidays[d] : blocksText(bl)),
        el("div", { class: "times", style: "margin-top:4px" }, l.map(b => el("span", { class: "tm" }, fmtTime(b.starts_at) + " " + b.client_name)))),
      el("b", { style: "color:var(--o2)" }, l.length ? zl(l.reduce((a, b) => a + money(b), 0)) : "")));
  }
  $("#timeline").replaceChildren(el("div", { class: "card", style: "padding:4px 16px" }, rows));
}
function minutesOf(d) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: TZ, hourCycle: "h23", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(d)).map(x => [x.type, x.value]));
  return +p.hour * 60 + +p.minute;
}
async function finishEarly(blocks, nowM) {
  const end = Math.ceil(nowM / 15) * 15;
  const nb = blocks.filter(b => toMin(b.s) < end).map(b => ({ s: b.s, e: toMin(b.e) > end ? fmtMin(end) : b.e }));
  const later = await fetchBookings(todayStr(0), todayStr(1), ["active"]);
  const clash = later.filter(b => minutesOf(b.starts_at) >= end);
  if (clash.length && !confirm(`Po ${fmtMin(end)} masz jeszcze ${clash.length} wizyt(y): ${clash.map(b => fmtTime(b.starts_at) + " " + b.client_name).join(", ")}. Zostaną w kalendarzu – zadzwoń do nich. Zamknąć resztę dnia?`)) return;
  const { error } = await sb.from("day_overrides").upsert({ day: todayStr(0), blocks: nb });
  if (error) return toast("Nie udało się", false);
  P.overrides[todayStr(0)] = nb; toast("Reszta dnia zamknięta dla klientów"); renderTab();
}
function waitlistSheet(day, w) {
  const close = openSheet("Lista oczekujących", el("p", { class: "muted", style: "margin-top:0" }, fmtDayLong(day) + ". Napisz, gdy zwolni się miejsce."),
    el("div", { class: "card", style: "padding:4px 16px" }, w.map(x => {
      const tel = digits(x.client_contact);
      return el("div", { class: "bk", style: "cursor:default" }, el("div", { class: "info" }, el("b", {}, x.client_name), el("br"), el("small", {}, fmtPhone(x.client_contact) + (x.service_name ? " · " + x.service_name : ""))),
        el("a", { class: "btn sm", href: smsHref(tel, `Cześć ${x.client_name}! Zwolniło się miejsce ${fmtDayLong(day)}. Zapisz się szybko: ${location.origin}/ – Rudy`), style: "text-decoration:none" }, "SMS"),
        el("button", { class: "btn sm ghost", onclick: async () => { await sb.from("waitlist").delete().eq("id", x.id); close(); toast("Usunięto z listy"); renderTab(); } }, "✕"));
    })));
}

// ================= LISTA =================
$("#showCancelled").onchange = () => renderList();
async function renderList() {
  const box = $("#list");
  if (!box.childElementCount) box.replaceChildren(el("div", { class: "empty" }, el("span", { class: "spin" })));
  let data;
  try { data = await fetchBookings(todayStr(0), todayStr(HORIZON), $("#showCancelled").checked ? null : ["active", "done", "noshow"]); }
  catch { return box.replaceChildren(errMsg("Nie udało się wczytać wizyt.")); }
  const seen = localStorage.getItem("rudy_seen") || "";
  localStorage.setItem("rudy_seen", new Date().toISOString()); $("#newBadge").classList.add("hidden");
  if (!data.length) return box.replaceChildren(el("div", { class: "card off" }, el("div", { class: "big" }, "PUSTO"), el("p", {}, "Brak zaplanowanych wizyt.")));
  const groups = {};
  data.forEach(b => (groups[dayKeyOf(b.starts_at)] ||= []).push(b));
  box.replaceChildren(...Object.entries(groups).flatMap(([day, l]) => [
    el("div", { class: "dayhead" }, (day === todayStr(0) ? "dziś, " : day === todayStr(1) ? "jutro, " : "") + fmtDayLong(day),
      el("span", { class: "pill" }, l.filter(b => ACTIVE.includes(b.status)).length)),
    el("div", { class: "card", style: "padding:4px 16px" }, l.map(b => el("div", { class: "bk" + (["cancelled", "noshow"].includes(b.status) ? " cancelled" : ""), onclick: () => bookingSheet(b) },
      el("div", { class: "t" }, fmtTime(b.starts_at)),
      el("div", { class: "info" },
        el("b", {}, b.client_name), " ",
        b.status === "active" && seen && b.created_at > seen ? el("span", { class: "pill new" }, "NOWA") : null,
        statusLabel(b) ? el("span", { class: "pill gray" }, statusLabel(b)) : null,
        el("br"), el("small", {}, b.service_name + (b.client_contact ? " · " + fmtPhone(b.client_contact) : ""))),
      el("div", { class: "muted" }, "›"))))
  ]));
}

// ================= DODAJ RĘCZNIE =================
$("#fab").onclick = () => addSheet(P.day < todayStr(0) ? todayStr(0) : P.day, "12:00");
function addSheet(dayV, timeV) {
  const day = el("input", { type: "date", value: dayV, required: true });
  const time = el("input", { type: "time", value: timeV, step: 300, required: true });
  const svc = el("select", {}, P.services.filter(s => s.active).map(s => el("option", { value: s.id }, `${s.name} (${s.duration_min} min)`)),
    el("option", { value: "block" }, "⛔ Blokada czasu (bez usługi)"));
  const len = el("input", { type: "number", value: 60, min: 5, step: 5 });
  const lenWrap = el("div", { class: "hidden" }, el("label", {}, "Ile minut zablokować"), len);
  svc.onchange = () => lenWrap.classList.toggle("hidden", svc.value !== "block");
  const name = el("input", { maxlength: 60, placeholder: "np. Marek" });
  const contact = el("input", { maxlength: 20, type: "tel", placeholder: "opcjonalnie" });
  contact.oninput = () => contact.value = fmtPhone(contact.value);
  const msg = el("div"), save = el("button", { class: "btn" }, "Dodaj");
  const close = openSheet("Dodaj wizytę",
    el("div", { class: "row2", style: "gap:10px" }, el("div", {}, el("label", {}, "Dzień"), day), el("div", {}, el("label", {}, "Godzina"), time)),
    el("label", {}, "Usługa"), svc, lenWrap, el("label", {}, "Imię / opis"), name, el("label", {}, "Telefon"), contact, save, msg);
  save.onclick = async () => {
    const isBlock = svc.value === "block", s = P.services.find(x => x.id == svc.value);
    const dur = isBlock ? +len.value : s.duration_min;
    if (!day.value || !time.value || !(dur >= 5)) return msg.replaceChildren(errMsg("Uzupełnij dzień, godzinę i czas."));
    const start = warsawDate(day.value, toMin(time.value));
    save.disabled = true;
    const { error } = await sb.from("bookings").insert({
      service_id: isBlock ? null : s.id, service_name: isBlock ? "Blokada" : s.name, price_pln: isBlock ? 0 : s.price_pln,
      starts_at: start.toISOString(), ends_at: new Date(start.getTime() + dur * 60000).toISOString(),
      client_name: name.value.trim() || (isBlock ? "Zajęte" : "Klient"), client_contact: contact.value.trim(), client_key: phoneKey(contact.value) || null
    });
    save.disabled = false;
    if (error) return msg.replaceChildren(errMsg(error.code === "23P01" ? "Ten czas nachodzi na inną wizytę." : "Nie udało się dodać."));
    close(); toast("Dodano"); P.day = day.value; renderTab();
  };
}

// ================= GRAFIK =================
function blocksEditor(initial, onChange) {
  let blocks = initial.map(b => ({ ...b }));
  const wrap = el("div", { class: "blocks" }), err = el("div", { class: "berr" });
  const emit = () => { const e = validateBlocks(blocks); err.textContent = e || ""; if (!e) onChange(blocks.map(b => ({ ...b })).sort((a, b) => a.s.localeCompare(b.s))); };
  function draw() {
    wrap.replaceChildren();
    const sorted = [...blocks].sort((x, y) => x.s.localeCompare(y.s));
    sorted.forEach((b, k) => {
      if (k) { const p = sorted[k - 1]; if (p.e && b.s && b.s > p.e) wrap.append(el("div", { class: "brkline" }, `☕ przerwa ${p.e}–${b.s}`)); }
      const s = el("input", { type: "time", value: b.s, step: 900, "aria-label": "Początek" }), e = el("input", { type: "time", value: b.e, step: 900, "aria-label": "Koniec" });
      s.onchange = () => { b.s = s.value; draw(); emit(); }; e.onchange = () => { b.e = e.value; draw(); emit(); };
      wrap.append(el("div", { class: "blk" }, s, el("span", { class: "dash" }, "–"), e,
        el("button", { class: "x", type: "button", title: "Usuń", "aria-label": "Usuń blok", onclick: () => { blocks.splice(blocks.indexOf(b), 1); draw(); emit(); } }, "×")));
    });
    wrap.append(el("button", { class: "addblk", type: "button", onclick: () => {
      const last = [...blocks].sort((a, b) => a.e.localeCompare(b.e)).pop();
      const s = last ? Math.min(toMin(last.e) + 60, 1380) : 600, e = Math.min(s + (last ? 180 : 480), 1439);
      blocks.push({ s: fmtMin(s), e: fmtMin(e) }); draw(); emit();
    } }, blocks.length ? "+ dodaj blok (po przerwie)" : "+ dodaj godziny pracy"), err);
  }
  draw();
  return wrap;
}
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
async function saveWeekday(wd, b) {
  const { error } = await sb.from("week_schedule").upsert({ weekday: wd, blocks: b });
  if (error) { toast("Nie udało się zapisać", false); return false; }
  P.week[wd] = b; return true;
}
function renderSched() {
  const wk = $("#week"); wk.replaceChildren();
  [1, 2, 3, 4, 5, 6, 0].forEach(wd => {
    const blocks = P.week[wd] || [];
    const sum = el("small", {}, blocksText(blocks));
    const on = el("input", { type: "checkbox", checked: blocks.length > 0, "aria-label": WD_LONG[wd] + " – pracuję" });
    const holder = el("div");
    const save = debounce(async b => { if (await saveWeekday(wd, b)) { sum.textContent = blocksText(b); toast("Zapisano"); renderExceptions(); } }, 700);
    const draw = () => holder.replaceChildren(on.checked ? el("div", {}, blocksEditor(P.week[wd]?.length ? P.week[wd] : [{ s: "10:00", e: "18:00" }], save),
      el("button", { class: "linkbtn", style: "margin-top:8px", onclick: () => copySheet(wd) }, "Skopiuj te godziny na inne dni")) : "");
    on.onchange = () => { if (on.checked) { draw(); save(P.week[wd]?.length ? P.week[wd] : [{ s: "10:00", e: "18:00" }]); } else { holder.replaceChildren(); save([]); } };
    draw();
    wk.append(el("div", { class: "wk" }, el("div", { class: "hd" }, el("div", {}, el("b", {}, WD_LONG[wd]), sum), el("label", { class: "sw" }, on, el("span"))), holder));
  });
  renderExceptions();
}
function copySheet(from) {
  const boxes = [1, 2, 3, 4, 5, 6, 0].filter(d => d !== from).map(d => ({ d, i: el("input", { type: "checkbox" }) }));
  const go = el("button", { class: "btn" }, "Kopiuj");
  const close = openSheet("Kopiuj " + WD_LONG[from].toLowerCase(), el("p", { class: "muted", style: "margin-top:0" }, "Godziny: " + blocksText(P.week[from] || [])),
    el("div", { class: "card", style: "padding:4px 16px" }, boxes.map(({ d, i }) => el("div", { class: "wk" }, el("div", { class: "hd" }, el("b", {}, WD_LONG[d]), el("label", { class: "sw" }, i, el("span")))))), go);
  go.onclick = async () => {
    for (const { d, i } of boxes) if (i.checked) await saveWeekday(d, P.week[from] || []);
    close(); toast("Skopiowano"); renderSched();
  };
}
async function renderExceptions() {
  const box = $("#exceptions"); box.replaceChildren();
  const { data: counts } = await sb.rpc("day_counts", { p_from: todayStr(0), p_to: todayStr(45) });
  const cnt = Object.fromEntries((counts || []).map(x => [x.day, x.cnt]));
  box.replaceChildren();
  for (let i = 0; i < 45; i++) {
    const day = todayStr(i), b = blocksFor(day, P.week, P.overrides), ov = P.overrides[day] !== undefined && !(P.holidays[day] && !b.length);
    const [, mo, d] = day.split("-");
    const cap = b.reduce((a, x) => a + toMin(x.e) - toMin(x.s), 0) / 60, n = cnt[day] || 0, fill = cap ? n / cap : 0;
    const dot = el("span", { style: `width:9px;height:9px;border-radius:50%;flex:0 0 9px;background:${!b.length ? "var(--line2)" : fill >= .8 ? "var(--err)" : fill >= .4 ? "var(--o)" : "var(--ok)"}`, title: `${n} wizyt` });
    box.append(el("div", { class: "exc", onclick: () => overrideSheet(day) },
      el("div", { class: "d" }, el("small", {}, i === 0 ? "dziś" : WD_SHORT[dayOfWeek(day)]), el("b", {}, +d), el("small", {}, MON_SHORT[+mo - 1])),
      dot,
      el("div", { class: "h" + (b.length ? "" : " off") }, P.holidays[day] && !b.length ? P.holidays[day] : blocksText(b), n ? el("small", { class: "muted" }, ` · ${n} wiz.`) : null),
      ov ? el("span", { class: "pill" + (b.length ? "" : " gray") }, b.length ? "zmienione" : "wolne") : null,
      el("span", { class: "chev" }, "›")));
  }
}
async function overrideSheet(day) {
  const has = P.overrides[day] !== undefined && !(P.holidays[day] && !(P.overrides[day] || []).length);
  let cur = blocksFor(day, P.week, P.overrides);
  const on = el("input", { type: "checkbox", checked: cur.length > 0 });
  const holder = el("div");
  const draw = () => holder.replaceChildren(on.checked ? blocksEditor(cur.length ? cur : [{ s: "10:00", e: "18:00" }], b => cur = b) : el("p", { class: "muted" }, "Tego dnia klienci nie zobaczą wolnych terminów."));
  on.onchange = () => { if (on.checked && !cur.length) cur = [{ s: "10:00", e: "18:00" }]; draw(); };
  draw();
  const booked = await fetchBookings(day, addDays(day, 1), ["active"]);
  const msg = el("div"), save = el("button", { class: "btn" }, "Zapisz ten dzień");
  const close = openSheet(fmtDayLong(day).toUpperCase(),
    el("p", { class: "muted", style: "margin-top:-4px" }, "Stały grafik: " + blocksText(P.week[dayOfWeek(day)] || []) + (P.holidays[day] ? ` · ${P.holidays[day]}` : "") + (booked.length ? ` · ${booked.length} wizyt` : "")),
    el("div", { class: "wk", style: "padding-top:0" }, el("div", { class: "hd" }, el("b", {}, "Pracuję tego dnia"), el("label", { class: "sw" }, on, el("span")))),
    holder, save,
    has ? el("button", { class: "btn ghost", onclick: async () => {
      const { error } = await sb.from("day_overrides").delete().eq("day", day);
      if (error) return toast("Nie udało się", false);
      Object.assign(P, await loadSchedule(addDays(todayStr(0), -7), todayStr(HORIZON))); close(); toast("Przywrócono stały grafik"); renderTab();
    } }, "↺ Przywróć stały grafik") : null, msg);
  save.onclick = async () => {
    const b = on.checked ? cur : [];
    const e = validateBlocks(b); if (e) return msg.replaceChildren(errMsg(e));
    const outside = booked.filter(x => { const s = minutesOf(x.starts_at), en = s + durMin(x); return !b.some(k => s >= toMin(k.s) && en <= toMin(k.e)); });
    if (outside.length && !save.dataset.ok) {
      save.dataset.ok = 1; save.textContent = "Zapisz mimo to";
      return msg.replaceChildren(errMsg(`Uwaga: ${outside.length} wizyt(y) wypada poza nowymi godzinami: ${outside.map(x => fmtTime(x.starts_at) + " " + x.client_name).join(", ")}. Wizyty zostaną – daj znać klientom.`));
    }
    const { error } = await sb.from("day_overrides").upsert({ day, blocks: b });
    if (error) return msg.replaceChildren(errMsg("Nie udało się zapisać."));
    P.overrides[day] = b; close(); toast("Zapisano"); renderTab();
  };
}
$("#vacBtn").onclick = () => {
  const from = el("input", { type: "date", value: todayStr(1) }), to = el("input", { type: "date", value: todayStr(7) });
  const msg = el("div"), save = el("button", { class: "btn" }, "Ustaw wolne");
  const close = openSheet("URLOP / WOLNE", el("p", { class: "muted", style: "margin-top:-4px" }, "W tych dniach klienci nie będą mogli się zapisać. Umówione wizyty zostają – sprawdź je w zakładce Wizyty."),
    el("div", { class: "row2", style: "gap:10px" }, el("div", {}, el("label", {}, "Od"), from), el("div", {}, el("label", {}, "Do (włącznie)"), to)), save, msg);
  save.onclick = async () => {
    if (!from.value || !to.value || to.value < from.value) return msg.replaceChildren(errMsg("Sprawdź daty."));
    const rows = []; for (let d = from.value; d <= to.value && rows.length < 120; d = addDays(d, 1)) rows.push({ day: d, blocks: [] });
    const { error } = await sb.from("day_overrides").upsert(rows);
    if (error) return msg.replaceChildren(errMsg("Nie udało się zapisać."));
    const clash = await fetchBookings(from.value, addDays(to.value, 1), ["active"]);
    rows.forEach(r => P.overrides[r.day] = []); close(); toast(`Wolne: ${rows.length} dni` + (clash.length ? ` · ${clash.length} wizyt do przełożenia!` : "")); renderTab();
  };
};

// ================= KLIENCI =================
let CL = null;
$("#cSearch").oninput = () => drawClients();
document.querySelectorAll("#cSort button").forEach(b => b.onclick = () => { P.csort = b.dataset.s; document.querySelectorAll("#cSort button").forEach(x => x.classList.toggle("sel", x === b)); drawClients(); });
async function loadClients() {
  const [all, notes] = await Promise.all([fetchAllBookings(), sb.from("clients").select("*")]);
  const map = {};
  for (const b of all) {
    if (!b.client_key) continue;
    const c = map[b.client_key] ||= { key: b.client_key, name: b.client_name, phone: b.client_contact, done: 0, noshow: 0, cancelled: 0, spent: 0, last: null, next: null, list: [] };
    c.list.push(b); c.name = b.client_name; c.phone = b.client_contact || c.phone;
    if (b.status === "done") { c.done++; c.spent += money(b); if (!c.last || b.starts_at > c.last) c.last = b.starts_at; }
    if (b.status === "noshow") c.noshow++;
    if (b.status === "cancelled") c.cancelled++;
    if (b.status === "active" && new Date(b.starts_at) > Date.now() && (!c.next || b.starts_at < c.next)) c.next = b.starts_at;
  }
  (notes.data || []).forEach(n => { if (map[n.client_key]) Object.assign(map[n.client_key], { note: n.note, blocked: n.blocked }); });
  CL = Object.values(map);
}
async function renderClients() {
  $("#clientList").replaceChildren(el("div", { class: "empty" }, el("span", { class: "spin" })));
  try { await loadClients(); } catch { return $("#clientList").replaceChildren(errMsg("Nie udało się wczytać klientów.")); }
  drawClients();
}
function drawClients() {
  if (!CL) return;
  const q = $("#cSearch").value.trim().toLowerCase(), qd = digits(q);
  let l = CL.filter(c => !q || c.name.toLowerCase().includes(q) || (qd && c.key.includes(qd)));
  const ts = c => c.last ? new Date(c.last).getTime() : 0;
  l.sort(P.csort === "top" ? (a, b) => b.done - a.done : P.csort === "old" ? (a, b) => (ts(a) || 9e15) - (ts(b) || 9e15) : (a, b) => ts(b) - ts(a));
  if (!l.length) return $("#clientList").replaceChildren(el("div", { class: "card off" }, el("div", { class: "big" }, "BRAK"), el("p", {}, q ? "Nikogo nie znaleziono." : "Klienci pojawią się po pierwszych rezerwacjach.")));
  const limit = Math.max(+(P.noshowLimit = P.set?.noshow_block || 0), 0);
  $("#clientList").replaceChildren(el("div", { class: "card", style: "padding:4px 16px" }, l.map(c => {
    const days = c.last ? Math.floor((Date.now() - new Date(c.last)) / 864e5) : null;
    const blocked = c.blocked || (limit && c.noshow >= limit);
    return el("div", { class: "bk", onclick: () => clientSheet(c.key) },
      el("div", { class: "info" }, el("b", {}, c.name), " ", blocked ? el("span", { class: "pill gray" }, "zablokowany") : null,
        c.next ? el("span", { class: "pill" }, "umówiony") : null, el("br"),
        el("small", {}, `${fmtPhone(c.phone)} · ${c.done} wizyt` + (days != null ? ` · ostatnio ${days === 0 ? "dziś" : days + " dni temu"}` : "") + (c.noshow ? ` · ${c.noshow}× nieobecny` : ""))),
      el("div", { class: "muted" }, "›"));
  })));
}
async function clientSheet(key) {
  if (!CL) await loadClients();
  const c = CL.find(x => x.key === key); if (!c) return toast("Nie znaleziono klienta", false);
  const tel = digits(c.phone);
  const note = el("textarea", { rows: 3, maxlength: 500, placeholder: "np. 3 na bokach, lubi krótko, nie gada rano" }, c.note || "");
  const blocked = el("input", { type: "checkbox", checked: !!c.blocked });
  const saveNote = async () => {
    const { error } = await sb.from("clients").upsert({ client_key: key, note: note.value.trim() || null, blocked: blocked.checked, updated_at: new Date().toISOString() });
    if (error) return toast("Nie udało się zapisać", false);
    c.note = note.value; c.blocked = blocked.checked; toast("Zapisano"); drawClients();
  };
  blocked.onchange = saveNote;
  const hist = [...c.list].sort((a, b) => b.starts_at.localeCompare(a.starts_at)).slice(0, 30);
  const close = openSheet(c.name,
    el("div", { class: "stats", style: "margin-top:0" },
      el("div", { class: "stat" }, el("small", {}, "Wizyty"), el("b", {}, c.done)),
      el("div", { class: "stat hl" }, el("small", {}, "Wydał"), el("b", {}, zl(c.spent))),
      el("div", { class: "stat" }, el("small", {}, "Nieobecny"), el("b", {}, c.noshow))),
    tel.length >= 9 ? el("div", { class: "row2" },
      el("a", { class: "btn", href: "tel:" + tel, style: "text-decoration:none;margin-top:0" }, "📞 Zadzwoń"),
      el("a", { class: "btn ghost", href: smsHref(tel, c.last && Date.now() - new Date(c.last) > 35 * 864e5 ? `Hej ${c.name}! Dawno Cię nie było – może czas na strzyżenie? Zapisy: ${location.origin}/ ✂️ Rudy` : ""), style: "text-decoration:none;margin-top:0" }, "💬 SMS")) : null,
    el("label", {}, "Notatka o kliencie"), note, el("button", { class: "btn sm ghost", style: "margin-top:8px", onclick: saveNote }, "Zapisz notatkę"),
    el("div", { class: "wk" }, el("div", { class: "hd" }, el("div", {}, el("b", {}, "Zablokuj rezerwacje online"), el("small", {}, "Będzie musiał się z Tobą skontaktować")), el("label", { class: "sw" }, blocked, el("span")))),
    el("div", { class: "sec-title", style: "font-size:22px;margin-top:10px" }, "Historia"),
    el("div", { class: "card", style: "padding:4px 16px" }, hist.map(b => el("div", { class: "bk" + (["cancelled", "noshow"].includes(b.status) ? " cancelled" : ""), onclick: () => { close(); bookingSheet(b); } },
      el("div", { class: "info" }, el("b", {}, fmtDayLong(dayKeyOf(b.starts_at)) + ", " + fmtTime(b.starts_at)), " ", statusLabel(b) ? el("span", { class: "pill gray" }, statusLabel(b)) : null,
        el("br"), el("small", {}, b.service_name + " · " + zl(money(b)) + (b.barber_note ? " · „" + b.barber_note + "”" : "")))))),
    armedBtn("Usuń dane tego klienta", async () => {
      const ids = c.list.filter(b => !(b.status === "active" && new Date(b.starts_at) > Date.now())).map(b => b.id);
      const { error } = await sb.from("bookings").update({ client_name: "Usunięty klient", client_contact: "", client_key: null, note: null, barber_note: null }).in("id", ids);
      await sb.from("clients").delete().eq("client_key", key);
      if (error) return toast("Nie udało się", false);
      close(); toast("Dane usunięte (statystyki zostają)"); renderClients();
    }));
}

// ================= WIĘCEJ =================
function renderMore() {
  const body = $("#moreBody");
  const views = { services: renderServices, settings: renderSettings, stats: renderStats, waitlist: renderWaitlist, export: renderExport, install: renderInstall };
  if (P.more) return views[P.more](body);
  const item = (k, ic, t, s) => el("button", { onclick: () => { P.more = k; renderMore(); window.scrollTo({ top: 0 }); } }, el("div", { class: "ic" }, ic), el("b", {}, t), el("small", {}, s));
  body.replaceChildren(el("div", { class: "sec-title" }, "Więcej"),
    el("div", { class: "menu" },
      item("stats", "📊", "Statystyki", "Zarobki i ruch"),
      item("services", "✂️", "Usługi", "Ceny, czasy, opisy"),
      item("settings", "⚙️", "Ustawienia", "Zasady rezerwacji"),
      item("waitlist", "🔔", "Oczekujący", "Lista chętnych"),
      item("export", "💾", "Kopia danych", "Pobierz CSV"),
      item("install", "📱", "Apka na telefon", "Jak zainstalować")),
    el("button", { class: "btn ghost", style: "margin-top:24px", onclick: async () => { await sb.auth.signOut(); location.reload(); } }, "Wyloguj"));
}
const backBtn = () => el("button", { class: "linkbtn", style: "margin-top:14px;font-size:14px", onclick: () => { P.more = null; renderMore(); } }, "‹ Więcej");

// ---------- Usługi ----------
function renderServices(body) {
  body.replaceChildren(backBtn(), el("div", { class: "sec-title" }, "Usługi"), el("p", { class: "sec-sub" }, "To widzą klienci przy rezerwacji. Kolejność zmienisz strzałkami."),
    el("div", { id: "svcList" }, P.services.map((s, i) => svcCard(s, i))),
    el("button", { class: "btn ghost", onclick: () => { $("#svcList").append(svcCard({}, -1)); $("#svcList").lastChild.scrollIntoView({ behavior: "smooth" }); } }, "+ Dodaj usługę"));
}
function svcCard(s, i) {
  const name = el("input", { value: s.name || "", maxlength: 80, placeholder: "np. Broda" });
  const desc = el("input", { value: s.description || "", maxlength: 140, placeholder: "np. konturowanie + olejek" });
  const price = el("input", { type: "number", min: 0, step: 1, value: s.price_pln ?? "", inputmode: "decimal", placeholder: "0" });
  const dur = el("input", { type: "number", min: 5, max: 480, step: 5, value: s.duration_min ?? 30, inputmode: "numeric" });
  const sw = (v, label, hint) => { const i = el("input", { type: "checkbox", checked: !!v }); return [i, el("div", { class: "wk", style: "padding:10px 0" }, el("div", { class: "hd" }, el("div", {}, el("b", { style: "font-size:14px" }, label), hint ? el("small", {}, hint) : null), el("label", { class: "sw" }, i, el("span"))))]; };
  const [active, aRow] = sw(s.active !== false, "Widoczna dla klientów");
  const [popular, pRow] = sw(s.popular, "Oznacz jako HIT");
  const [from, fRow] = sw(s.price_from, "Cena „od”", "gdy cena zależy od długości włosów");
  const [link, lRow] = sw(s.link_only, "Tylko z tajnego linku", "widoczna pod adresem z ?vip na końcu");
  const msg = el("div");
  const save = async () => {
    const row = { name: name.value.trim(), description: desc.value.trim() || null, price_pln: +price.value || 0, duration_min: +dur.value,
      active: active.checked, popular: popular.checked, price_from: from.checked, link_only: link.checked };
    if (!row.name || !(row.duration_min >= 5)) return msg.replaceChildren(errMsg("Uzupełnij nazwę i czas."));
    const { error } = s.id ? await sb.from("services").update(row).eq("id", s.id) : await sb.from("services").insert({ ...row, sort: P.services.length + 1 });
    if (error) return msg.replaceChildren(errMsg("Nie udało się zapisać."));
    await loadServices(); renderMore(); toast("Zapisano usługę");
  };
  const move = async d => {
    const j = i + d; if (j < 0 || j >= P.services.length) return;
    const a = P.services[i], b = P.services[j];
    await Promise.all([sb.from("services").update({ sort: j + 1 }).eq("id", a.id), sb.from("services").update({ sort: i + 1 }).eq("id", b.id)]);
    await loadServices(); renderMore();
  };
  return el("div", { class: "card", style: "margin-bottom:12px" },
    s.id ? el("div", { style: "display:flex;justify-content:space-between;align-items:center" }, el("b", {}, s.name), el("div", { class: "ord" },
      el("button", { onclick: () => move(-1), "aria-label": "W górę" }, "↑"), el("button", { onclick: () => move(1), "aria-label": "W dół" }, "↓"))) : null,
    el("label", {}, "Nazwa"), name, el("label", {}, "Opis (jedno zdanie)"), desc,
    el("div", { class: "row2", style: "gap:10px" }, el("div", {}, el("label", {}, "Cena (zł)"), price), el("div", {}, el("label", {}, "Czas (min)"), dur)),
    aRow, pRow, fRow, lRow,
    el("button", { class: "btn", onclick: save, style: "padding:13px" }, s.id ? "Zapisz" : "Dodaj usługę"), msg);
}

// ---------- Ustawienia ----------
function renderSettings(body) {
  const s = P.set;
  const num = (k, min, max, stepv) => el("input", { type: "number", value: s[k] ?? "", min, max, step: stepv || 1, inputmode: "numeric", "data-k": k });
  const row = (label, hint, input) => el("div", { class: "setrow" }, el("div", {}, el("b", { style: "font-size:14px" }, label), hint ? el("small", {}, hint) : null), input);
  const stepSel = el("select", { "data-k": "slot_step_min" }, [5, 10, 15, 20, 30, 60].map(v => el("option", { value: v, selected: s.slot_step_min === v }, v + " min")));
  const hol = el("input", { type: "checkbox", checked: s.holidays_off }), season = el("input", { type: "checkbox", checked: s.season_fx });
  const txt = (k, ph, max) => el("input", { value: s[k] || "", placeholder: ph, maxlength: max || 120, "data-k": k });
  const about = el("textarea", { rows: 3, maxlength: 500, placeholder: "2–3 zdania o sobie", "data-k": "about" }, s.about || "");
  const addr = el("input", { value: P.priv?.address || "", maxlength: 120, placeholder: "ul. …, Gdynia" });
  const msg = el("div"), save = el("button", { class: "btn" }, "Zapisz ustawienia");
  body.replaceChildren(backBtn(), el("div", { class: "sec-title" }, "Ustawienia"),
    el("div", { class: "card" },
      row("Przerwa po wizycie", "minuty na ogarnięcie i kawę", num("buffer_min", 0, 120, 5)),
      row("Godziny co", "co ile minut klient widzi start", stepSel),
      row("Rezerwacje do przodu", "ile dni naprzód", num("days_ahead", 1, 180)),
      row("Najwcześniej przed wizytą", "minuty, np. 120 = 2 h", num("min_lead_min", 0, 10080, 15)),
      row("Odwołanie / zmiana online", "najpóźniej tyle minut przed", num("cancel_limit_min", 0, 10080, 15)),
      row("Limit wizyt dziennie", "puste = bez limitu", num("daily_limit", 1, 50)),
      row("Blokada po nieobecnościach", "0 = wyłączona", num("noshow_block", 0, 20)),
      el("div", { class: "wk", style: "padding:12px 0" }, el("div", { class: "hd" }, el("div", {}, el("b", { style: "font-size:14px" }, "Święta wolne automatycznie"), el("small", {}, "w tym Wigilia; pojedynczy dzień możesz odblokować w Grafiku")), el("label", { class: "sw" }, hol, el("span")))),
      el("div", { class: "wk", style: "padding:12px 0" }, el("div", { class: "hd" }, el("div", {}, el("b", { style: "font-size:14px" }, "Sezonowe ozdoby"), el("small", {}, "np. śnieg w grudniu")), el("label", { class: "sw" }, season, el("span"))))),
    el("div", { class: "sec-title", style: "font-size:24px" }, "Strona dla klientów"),
    el("div", { class: "card" },
      el("label", {}, "Hasło pod logo"), txt("tagline", "Umów wizytę w minutę…", 120),
      el("label", {}, "Miasto (widoczne dla wszystkich)"), txt("city", "Gdynia", 60),
      el("label", {}, "Pełny adres (widzi tylko ten, kto zarezerwował)"), addr,
      el("label", {}, "Płatność"), txt("payment_info", "Gotówka lub BLIK na miejscu", 80),
      el("label", {}, "O mnie"), about,
      el("label", {}, "Instagram (nazwa profilu)"), txt("instagram", "np. rudy.barber", 60),
      el("label", {}, "TikTok (nazwa profilu)"), txt("tiktok", "np. rudybarber", 60),
      el("label", {}, "Playlista (link Spotify)"), txt("playlist_url", "https://open.spotify.com/…", 200)),
    save, msg);
  save.onclick = async () => {
    const patch = { holidays_off: hol.checked, season_fx: season.checked, updated_at: new Date().toISOString() };
    body.querySelectorAll("[data-k]").forEach(i => {
      const k = i.dataset.k, v = i.value.trim();
      patch[k] = i.type === "number" || k === "slot_step_min" ? (v === "" ? null : +v) : (v || null);
    });
    if (patch.daily_limit === 0) patch.daily_limit = null;
    for (const k of ["buffer_min", "days_ahead", "min_lead_min", "cancel_limit_min", "noshow_block"]) if (patch[k] == null) patch[k] = 0;
    if (!patch.days_ahead) patch.days_ahead = 30;
    for (const k of ["city", "payment_info", "tagline"]) if (!patch[k]) delete patch[k];
    const [a, b] = await Promise.all([sb.from("settings").update(patch).eq("id", 1), sb.from("private_settings").update({ address: addr.value.trim() }).eq("id", 1)]);
    if (a.error || b.error) return msg.replaceChildren(errMsg("Nie udało się zapisać. Sprawdź, czy liczby mieszczą się w zakresie."));
    await reloadAll(); toast("Zapisano ustawienia"); renderMore();
  };
}

// ---------- Statystyki ----------
async function renderStats(body) {
  const t = todayStr(0), monthStart = t.slice(0, 8) + "01";
  const prevMonth = (() => { const [y, m] = t.split("-").map(Number); const d = new Date(Date.UTC(y, m - 2, 1)); return d.toISOString().slice(0, 10); })();
  const periods = { week: ["Ten tydzień", weekStart(t), addDays(weekStart(t), 7)], month: ["Ten miesiąc", monthStart, addDays(t, 40).slice(0, 8) + "01"],
    prev: ["Poprzedni miesiąc", prevMonth, monthStart], year: ["Ten rok", t.slice(0, 4) + "-01-01", (+t.slice(0, 4) + 1) + "-01-01"] };
  P.speriod ||= "month";
  const seg = el("div", { class: "seg", style: "margin-bottom:14px" }, Object.entries(periods).map(([k, [n]]) => el("button", { class: P.speriod === k ? "sel" : "", onclick: () => { P.speriod = k; renderMore(); } }, n)));
  const out = el("div", {}, el("div", { class: "empty" }, el("span", { class: "spin" })));
  body.replaceChildren(backBtn(), el("div", { class: "sec-title" }, "Statystyki"), seg, out);
  const [, from, to] = periods[P.speriod];
  let l; try { l = await fetchBookings(from, to, null); } catch { return out.replaceChildren(errMsg("Nie udało się wczytać.")); }
  l = l.filter(b => b.service_name !== "Blokada");
  const done = l.filter(b => b.status === "done"), planned = l.filter(b => b.status === "active"), noshow = l.filter(b => b.status === "noshow"), canc = l.filter(b => b.status === "cancelled");
  const earned = done.reduce((a, b) => a + money(b), 0), plannedV = planned.reduce((a, b) => a + money(b), 0);
  const svc = {}; [...done, ...planned].forEach(b => (b.services || [{ name: b.service_name }]).forEach(s => svc[s.name] = (svc[s.name] || 0) + 1));
  const wd = [0, 0, 0, 0, 0, 0, 0]; [...done, ...planned].forEach(b => wd[(dayOfWeek(dayKeyOf(b.starts_at)) + 6) % 7]++);
  const max = Math.max(1, ...wd);
  const keys = new Set(l.map(b => b.client_key).filter(Boolean));
  const firstSeen = {}; (await fetchAllBookings().catch(() => [])).forEach(b => { if (b.client_key && (!firstSeen[b.client_key] || b.starts_at < firstSeen[b.client_key])) firstSeen[b.client_key] = b.starts_at; });
  const newC = [...keys].filter(k => firstSeen[k] >= warsawDate(from, 0).toISOString()).length;
  const tipSum = done.reduce((a, b) => a + Math.max(0, Number(b.paid_pln ?? b.price_pln) - Number(b.price_pln || 0)), 0);
  out.replaceChildren(
    el("div", { class: "stats" },
      el("div", { class: "stat hl" }, el("small", {}, "Zarobione"), el("b", {}, zl(earned))),
      el("div", { class: "stat" }, el("small", {}, "Zrobione"), el("b", {}, done.length)),
      el("div", { class: "stat" }, el("small", {}, "Średnio"), el("b", {}, done.length ? zl(Math.round(earned / done.length)) : "–"))),
    el("div", { class: "card" },
      el("div", { class: "kv" }, el("span", {}, "Zaplanowane (jeszcze przed)"), el("b", {}, `${planned.length} · ${zl(plannedV)}`)),
      el("div", { class: "kv" }, el("span", {}, "Napiwki"), el("b", {}, zl(tipSum))),
      el("div", { class: "kv" }, el("span", {}, "Nowi klienci"), el("b", {}, newC)),
      el("div", { class: "kv" }, el("span", {}, "Nie przyszli"), el("b", {}, noshow.length + (l.length ? ` (${Math.round(noshow.length / Math.max(1, done.length + noshow.length) * 100)}%)` : ""))),
      el("div", { class: "kv" }, el("span", {}, "Odwołane"), el("b", {}, canc.length)),
      el("div", { class: "kv" }, el("span", {}, "Najpopularniejsza usługa"), el("b", {}, Object.entries(svc).sort((a, b) => b[1] - a[1])[0]?.[0] || "–"))),
    el("div", { class: "sec-title", style: "font-size:22px" }, "Wizyty wg dnia tygodnia"),
    el("div", { class: "card" }, el("div", { class: "barchart" }, ["pn", "wt", "śr", "cz", "pt", "sb", "nd"].map((n, i) =>
      el("div", { class: "c" }, el("span", { class: "v" }, wd[i] || ""), el("div", { class: "b", style: `height:${wd[i] / max * 85}%` }), el("small", {}, n))))));
}

// ---------- Lista oczekujących ----------
async function renderWaitlist(body) {
  const { data } = await sb.from("waitlist").select("*").gte("day", todayStr(0)).order("day").order("created_at");
  const groups = {}; (data || []).forEach(w => (groups[w.day] ||= []).push(w));
  body.replaceChildren(backBtn(), el("div", { class: "sec-title" }, "Oczekujący"),
    el("p", { class: "sec-sub" }, "Klienci, którzy chcą wejść w pełny dzień. Kliknij dzień, żeby wysłać SMS."),
    Object.keys(groups).length ? el("div", { class: "card", style: "padding:4px 16px" }, Object.entries(groups).map(([d, w]) => el("div", { class: "exc", onclick: () => waitlistSheet(d, w) },
      el("div", { class: "h" }, el("b", {}, fmtDayLong(d)), el("br"), el("small", { class: "muted" }, w.map(x => x.client_name).join(", "))), el("span", { class: "pill" }, w.length), el("span", { class: "chev" }, "›"))))
      : el("div", { class: "card off" }, el("div", { class: "big" }, "PUSTO"), el("p", {}, "Nikt nie czeka.")));
}

// ---------- Eksport ----------
function renderExport(body) {
  const go = el("button", { class: "btn" }, "💾 Pobierz wszystkie wizyty (CSV)");
  body.replaceChildren(backBtn(), el("div", { class: "sec-title" }, "Kopia danych"),
    el("p", { class: "sec-sub" }, "Plik otworzysz w Excelu albo Arkuszach Google. Warto pobrać raz w miesiącu jako kopię zapasową."), go);
  go.onclick = async () => {
    const all = await fetchAllBookings();
    const cols = ["data", "godzina", "koniec", "status", "klient", "telefon", "usługa", "cena", "zapłacono", "uwagi klienta", "notatka", "kod", "utworzono"];
    const esc = v => { const s = v == null ? "" : String(v); return /[;"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const rows = all.map(b => [dayKeyOf(b.starts_at), fmtTime(b.starts_at), fmtTime(b.ends_at), statusLabel(b) || "zaplanowana", b.client_name, b.client_contact, b.service_name,
      b.price_pln, b.paid_pln, b.note, b.barber_note, b.cancel_code, b.created_at?.slice(0, 16).replace("T", " ")].map(esc).join(";"));
    const blob = new Blob(["﻿" + [cols.join(";"), ...rows].join("\r\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    el("a", { href: url, download: `rudy-wizyty-${todayStr(0)}.csv` }).click(); setTimeout(() => URL.revokeObjectURL(url), 5000);
    toast(`Pobrano ${all.length} wizyt`);
  };
}
function renderInstall(body) {
  body.replaceChildren(backBtn(), el("div", { class: "sec-title" }, "Apka na telefon"),
    el("div", { class: "card" },
      el("b", {}, "Android (Chrome)"), el("p", { class: "muted" }, "Otwórz panel w Chrome → menu ⋮ → „Zainstaluj aplikację” albo „Dodaj do ekranu głównego”."),
      el("b", {}, "iPhone (Safari)"), el("p", { class: "muted", style: "margin-bottom:0" }, "Otwórz panel w Safari → przycisk Udostępnij □↑ → „Do ekranu początkowego”.")));
}

// ================= nowe rezerwacje: dźwięk + licznik =================
function beep() {
  try { const a = new (window.AudioContext || window.webkitAudioContext)(), o = a.createOscillator(), g = a.createGain();
    o.connect(g); g.connect(a.destination); o.frequency.value = 880; g.gain.setValueAtTime(.15, a.currentTime); g.gain.exponentialRampToValueAtTime(.001, a.currentTime + .6);
    o.start(); o.stop(a.currentTime + .6); } catch {}
  navigator.vibrate?.([120, 80, 120]);
}
async function checkNew() {
  const { data } = await sb.from("bookings").select("id,created_at,client_name,starts_at").eq("status", "active").gt("created_at", P.lastNew).order("created_at", { ascending: false });
  if (data?.length) {
    P.lastNew = data[0].created_at; localStorage.setItem("rudy_lastnew", P.lastNew);
    beep(); toast(`Nowa wizyta: ${data[0].client_name}, ${fmtDayLong(dayKeyOf(data[0].starts_at))} ${fmtTime(data[0].starts_at)}`);
    const seen = localStorage.getItem("rudy_seen") || "";
    const { count } = await sb.from("bookings").select("id", { count: "exact", head: true }).eq("status", "active").gt("created_at", seen || "1970-01-01");
    if (count) { $("#newBadge").textContent = count; $("#newBadge").classList.remove("hidden"); }
    if (["day", "list"].includes(P.tab) && !document.querySelector(".sheet")) renderTab();
  }
}
const alive = () => !document.hidden && !$("#app").classList.contains("hidden");
setInterval(() => { if (alive()) { checkNew(); if (!document.querySelector(".sheet") && P.tab === "day") renderTab(); } }, 45000);
document.addEventListener("visibilitychange", () => { if (alive()) { checkNew(); if (!document.querySelector(".sheet") && ["day", "list"].includes(P.tab)) renderTab(); } });

boot();
