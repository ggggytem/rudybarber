// Efekty wizualne strony klienta (bez wpływu na logikę rezerwacji)
(() => {
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;

  // litery napisu wjeżdżają po kolei
  document.querySelectorAll(".wordmark > span").forEach((w, wi) => {
    const t = w.textContent; w.textContent = "";
    [...t].forEach((ch, i) => w.append(Object.assign(document.createElement("i"), { textContent: ch, style: `--d:${(wi * 4 + i) * 55}ms` })));
  });
  requestAnimationFrame(() => document.body.classList.add("ready"));

  // poświata za palcem / kursorem na kartach
  document.addEventListener("pointermove", e => {
    const c = e.target.closest?.(".svc,.card,.quick,.day,.time"); if (!c) return;
    const r = c.getBoundingClientRect();
    c.style.setProperty("--mx", ((e.clientX - r.left) / r.width * 100) + "%");
    c.style.setProperty("--my", ((e.clientY - r.top) / r.height * 100) + "%");
  }, { passive: true });

  // delikatny paralaksa tła przy przewijaniu
  if (!calm) addEventListener("scroll", () => document.documentElement.style.setProperty("--sy", scrollY), { passive: true });

  // konfetti po udanej rezerwacji
  const done = document.getElementById("done");
  if (done) new MutationObserver(() => { if (!done.classList.contains("hidden")) setTimeout(burst, 450); }).observe(done, { attributes: true, attributeFilter: ["class"] });
  function burst() {
    if (calm) return;
    const box = document.createElement("div"); box.className = "confetti"; box.setAttribute("aria-hidden", "true");
    const cols = ["#ff7a1a", "#ffa149", "#ffcf9e", "#fff3e6", "#d9560a"];
    for (let i = 0; i < 70; i++) {
      const p = document.createElement("i"), a = Math.random() * Math.PI * 2, v = 140 + Math.random() * 260;
      p.style.cssText = `--x:${Math.cos(a) * v}px;--y:${Math.sin(a) * v - 120}px;--r:${Math.random() * 720 - 360}deg;background:${cols[i % cols.length]};` +
        `animation-delay:${Math.random() * 120}ms;width:${6 + Math.random() * 6}px;height:${4 + Math.random() * 10}px`;
      box.append(p);
    }
    const ck = done.querySelector(".check")?.getBoundingClientRect();
    if (ck && ck.top > 0 && ck.top < innerHeight) box.style.top = (ck.top + ck.height / 2) + "px";
    document.body.append(box); setTimeout(() => box.remove(), 2200);
  }
})();
