/* Home page: the work tabs, and the drawing of David at his desk.
   Everything here is an extra. Without JavaScript, both work lists show and every object is a plain link. */
(function () {
  "use strict";
  var still = window.matchMedia("(prefers-reduced-motion: reduce)");

  // ---- Work tabs ----
  var tabs = document.querySelector(".tabs");
  var buttons = [].slice.call(tabs.querySelectorAll("button"));
  function show(id) {
    buttons.forEach(function (b) {
      var on = b.getAttribute("aria-controls") === id;
      b.setAttribute("aria-pressed", on);
      document.getElementById(b.getAttribute("aria-controls")).hidden = !on;
    });
  }
  buttons.forEach(function (b) {
    b.addEventListener("click", function () { show(b.getAttribute("aria-controls")); });
  });
  document.documentElement.classList.add("has-tabs");
  tabs.hidden = false;
  show("work-own");

  // A link to a project works even when its tab is hidden.
  document.addEventListener("click", function (e) {
    var a = e.target.closest && e.target.closest('a[href^="#work-"]');
    if (a) show("work-own");
  });

  // ---- The monitor shows one project at a time ----
  var scene = document.getElementById("desk-scene");
  var monitor = document.getElementById("desk-monitor");
  var screen = document.getElementById("desk-screen");
  var ART = {
    cube: '<path d="M548 262l22 12v24l-22 12-22-12v-24z" fill="#f59a4c"/><path d="M548 286v24M548 286l-22-12M548 286l22-12" stroke="#fff" stroke-width="3"/>',
    line: '<path d="M508 304l18-20 14 10 18-28 24 6" fill="none" stroke="#f59a4c" stroke-width="6" stroke-linejoin="round" stroke-linecap="round"/>',
    chart: '<g fill="#f59a4c"><rect x="516" y="284" width="14" height="24"/><rect x="538" y="268" width="14" height="40"/><rect x="560" y="276" width="14" height="32"/></g>',
    arm: '<path d="M530 308v-26l28-14" fill="none" stroke="#f59a4c" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/><rect x="514" y="304" width="32" height="7" fill="#16245a"/>',
  };
  var shows = [].slice.call(document.querySelectorAll(".card[data-screen]")).map(function (c) {
    return { id: c.id, name: c.querySelector("h4").textContent, lines: c.getAttribute("data-screen").split("|"), art: ART[c.getAttribute("data-icon")] || "" };
  });
  var at = Math.max(0, shows.findIndex(function (s) { return s.id === "work-printgen"; }));
  var paused = false;
  function text(x, y, words, size, weight, fill) {
    return '<text x="' + x + '" y="' + y + '" font-size="' + size + '" font-weight="' + weight + '" fill="' + fill + '">' + words + "</text>";
  }
  function paint() {
    var s = shows[at];
    if (!s) return;
    screen.innerHTML = s.lines.map(function (l, i) { return text(388, 222 + i * 26, l, 23, 800, "#16245a"); }).join("") +
      '<rect x="388" y="276" width="104" height="32" rx="6" fill="#16245a"/>' + text(402, 298, "See project", 15, 700, "#fff") + s.art;
    monitor.setAttribute("href", "#" + s.id);
    monitor.setAttribute("aria-label", "Monitor: see " + s.name);
  }
  paint();
  ["mouseenter", "focus"].forEach(function (n) { monitor.addEventListener(n, function () { paused = true; }); });
  ["mouseleave", "blur"].forEach(function (n) { monitor.addEventListener(n, function () { paused = false; }); });
  setInterval(function () {
    if (paused || still.matches || document.hidden || !shows.length) return;
    at = (at + 1) % shows.length;
    paint();
  }, 4000);

  // ---- Eyes and head follow the pointer ----
  var eyes = document.getElementById("desk-eyes");
  var head = document.getElementById("desk-head");
  var waiting = false;
  window.addEventListener("pointermove", function (e) {
    if (still.matches || waiting) return;
    waiting = true;
    requestAnimationFrame(function () {
      waiting = false;
      var box = scene.getBoundingClientRect();
      if (box.bottom < 0) return;
      var scale = box.width / 780;
      var x = e.clientX - box.left - 220 * scale;
      var y = e.clientY - box.top - 128 * scale;
      var d = Math.hypot(x, y) || 1;
      var pull = Math.min(1, d / 160);
      eyes.setAttribute("transform", "translate(" + (x / d) * 3.6 * pull + " " + (y / d) * 2.6 * pull + ")");
      head.setAttribute("transform", "rotate(" + (x / d) * 3 * pull + " 220 180)");
    });
  }, { passive: true });
})();
