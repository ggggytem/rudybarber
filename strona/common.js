// Wspólne funkcje: czas zawsze liczony w strefie Europe/Warsaw, niezależnie od ustawień telefonu.
const TZ = "Europe/Warsaw";
const CFG = window.RUDY_CONFIG;
const sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_KEY);

function tzOffsetMs(date) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit"
  }).formatToParts(date).map(x => [x.type, x.value]));
  const asUTC = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return asUTC - Math.floor(date.getTime() / 1000) * 1000;
}
// "2026-12-18" + 600 minut → Date (moment w czasie polskim)
function warsawDate(dayStr, minutes) {
  const [y, m, d] = dayStr.split("-").map(Number);
  const guess = Date.UTC(y, m - 1, d, 0, minutes);
  let t = guess - tzOffsetMs(new Date(guess));
  t = guess - tzOffsetMs(new Date(t));
  return new Date(t);
}
// Dzisiejsza data w Polsce jako "YYYY-MM-DD"
function todayStr(offsetDays = 0) {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date());
  return addDays(p, offsetDays);
}
function addDays(dayStr, n) {
  const [y, m, d] = dayStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return dt.toISOString().slice(0, 10);
}
function dayOfWeek(dayStr) { // 0 = niedziela
  const [y, m, d] = dayStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}
const toMin = t => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
const fmtMin = m => String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");
const fmtTime = d => new Intl.DateTimeFormat("pl-PL", { timeZone: TZ, hour: "2-digit", minute: "2-digit" }).format(new Date(d));
const fmtDayLong = dayStr => new Intl.DateTimeFormat("pl-PL", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" })
  .format(new Date(dayStr + "T12:00:00Z"));
const dayKeyOf = d => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date(d));
const WD_SHORT = ["nd", "pn", "wt", "śr", "cz", "pt", "sb"];
const MON_SHORT = ["sty", "lut", "mar", "kwi", "maj", "cze", "lip", "sie", "wrz", "paź", "lis", "gru"];
const zl = v => Number(v).toLocaleString("pl-PL", { maximumFractionDigits: 2 }) + " zł";

function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (v === true) e.setAttribute(k, "");
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  for (const k of kids.flat()) if (k != null) e.append(k instanceof Node ? k : document.createTextNode(String(k)));
  return e;
}
const $ = s => document.querySelector(s);

// ---------- v2: logo, grafik z blokami, okienka ----------
const LOGO_SVG = `<svg viewBox="0 0 64 64" fill="none" stroke="#1a0d02" stroke-width="4.5" stroke-linecap="round" aria-hidden="true">
  <circle cx="19" cy="47" r="8"/><circle cx="45" cy="47" r="8"/>
  <path d="M24 41 L47 8"/><path d="M40 41 L17 8"/><circle cx="32" cy="24.5" r="2.6" fill="#1a0d02" stroke="none"/></svg>`;
function logoEl(cls = "badge-logo") { const d = el("div", { class: cls }); d.innerHTML = LOGO_SVG; return d; }

const WD_LONG = ["Niedziela", "Poniedziałek", "Wtorek", "Środa", "Czwartek", "Piątek", "Sobota"];

// Godziny pracy w danym dniu: wyjątek albo stały grafik
function blocksFor(day, week, overrides) {
  const b = overrides[day] !== undefined ? overrides[day] : (week[dayOfWeek(day)] || []);
  return [...b].sort((x, y) => x.s.localeCompare(y.s));
}
const blocksText = b => b.length ? b.map(x => `${x.s}–${x.e}`).join(", ") : "wolne";
function validateBlocks(b) {
  const s = [...b].sort((x, y) => x.s.localeCompare(y.s));
  for (let i = 0; i < s.length; i++) {
    if (!s[i].s || !s[i].e) return "Uzupełnij godziny.";
    if (s[i].e <= s[i].s) return "Koniec bloku musi być później niż początek.";
    if (i && s[i].s < s[i - 1].e) return "Bloki nachodzą na siebie.";
  }
  return null;
}
async function loadSchedule(from, to) {
  const [w, o, h] = await Promise.all([
    sb.from("week_schedule").select("*"),
    sb.from("day_overrides").select("*").gte("day", from).lte("day", to),
    sb.rpc("closed_days", { p_from: from, p_to: to })
  ]);
  if (w.error || o.error) throw (w.error || o.error);
  const overrides = Object.fromEntries(o.data.map(r => [r.day, r.blocks]));
  const holidays = {};
  (h.data || []).forEach(r => { holidays[r.day] = r.name; if (overrides[r.day] === undefined) overrides[r.day] = []; });
  return { week: Object.fromEntries(w.data.map(r => [r.weekday, r.blocks])), overrides, holidays };
}
async function loadSettings() {
  const { data, error } = await sb.from("settings").select("*").eq("id", 1).single();
  if (error) throw error;
  return data;
}
const digits = s => String(s || "").replace(/\D/g, "");
const phoneKey = s => digits(s).slice(-9);
function fmtPhone(v) {
  const d = digits(v); const k = d.length > 9 && d.startsWith("48") ? d.slice(2) : d;
  return k.replace(/(\d{3})(?=\d)/g, "$1 ").trim();
}
function smsHref(phone, body) { return "sms:" + phone + "?&body=" + encodeURIComponent(body); }

// ---------- okno od dołu + dymek ----------
function openSheet(title, ...content) {
  const ov = el("div", { class: "overlay" });
  const sh = el("div", { class: "sheet", role: "dialog" }, el("div", { class: "grab" }), title ? el("h3", {}, title) : null, ...content);
  const close = () => { ov.remove(); sh.remove(); document.body.style.overflow = ""; };
  ov.onclick = close;
  document.body.append(ov, sh); document.body.style.overflow = "hidden";
  return close;
}
function toast(text, ok = true) {
  const t = el("div", { class: "toast" + (ok ? " ok" : "") }, text);
  document.body.append(t); setTimeout(() => t.remove(), 2200);
}

// ---------- kalendarz (.ics) ----------
function icsFor({ title, start, end, details, location }) {
  const f = d => new Date(d).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const esc = s => String(s).replace(/[\\,;]/g, m => "\\" + m).replace(/\n/g, "\\n");
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Rudy barber//PL", "BEGIN:VEVENT",
    "UID:" + f(start) + "-" + Math.random().toString(36).slice(2) + "@rudybarber", "DTSTAMP:" + f(Date.now()),
    "DTSTART:" + f(start), "DTEND:" + f(end), "SUMMARY:" + esc(title), "DESCRIPTION:" + esc(details), ...(location ? ["LOCATION:" + esc(location)] : []),
    "BEGIN:VALARM", "TRIGGER:-PT2H", "ACTION:DISPLAY", "DESCRIPTION:" + esc(title), "END:VALARM",
    "END:VEVENT", "END:VCALENDAR"].join("\r\n");
}
function googleCalUrl({ title, start, end, details, location }) {
  const f = d => new Date(d).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  return "https://calendar.google.com/calendar/render?action=TEMPLATE&text=" + encodeURIComponent(title) +
    "&dates=" + f(start) + "/" + f(end) + "&details=" + encodeURIComponent(details) + (location ? "&location=" + encodeURIComponent(location) : "");
}
