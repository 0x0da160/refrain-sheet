// SPDX-License-Identifier: MIT
// Header theme switch, the hero figure, then the page demos.
//
// Theme: System (no data-theme on <html>, so the design tokens follow the
// OS setting), Light or Dark (data-theme on <html>). A Light or Dark choice
// is remembered in localStorage and applied before first paint by
// partials/theme-init.html; System forgets it. The switch stays hidden
// without JavaScript, where the page simply follows the OS.
(function () {
  var KEY = 'rs-theme';
  var root = document.documentElement;
  // The header has the switch; the footer repeats it for narrow screens,
  // where the header has no room for it.
  var groups = document.querySelectorAll('[data-theme-switch]');
  var buttons = document.querySelectorAll('[data-theme-switch] [data-theme-choice]');
  if (!groups.length) return;

  function current() {
    var theme = root.getAttribute('data-theme');
    return theme === 'light' || theme === 'dark' ? theme : 'system';
  }

  function show() {
    for (var i = 0; i < buttons.length; i++) {
      var on = buttons[i].getAttribute('data-theme-choice') === current();
      buttons[i].setAttribute('aria-pressed', String(on));
    }
  }

  function choose(event) {
    var button = event.target.closest('[data-theme-choice]');
    if (!button) return;
    var choice = button.getAttribute('data-theme-choice');
    if (choice === 'system') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', choice);
    try {
      if (choice === 'system') window.localStorage.removeItem(KEY);
      else window.localStorage.setItem(KEY, choice);
    } catch (e) {
      /* storage disabled: the choice lasts for this page view */
    }
    show();
  }

  for (var i = 0; i < groups.length; i++) {
    groups[i].addEventListener('click', choose);
    groups[i].hidden = false;
  }
  show();
})();

// Hero figure (site/partials/hero.html): one CSV as a table and as its
// bytes, "before" (as opened) or "after" (one cell fixed and saved). The
// page is rendered on "after", which is where it stays without JavaScript.
// With it, the switch appears, and the first time the figure comes into
// view it starts on "before" and plays the change once (under five seconds,
// so it needs no pause button); with reduced motion it just stays on "after".
(function () {
  var figure = document.querySelector('[data-proof]');
  if (!figure) return;
  var group = figure.querySelector('[data-proof-switch]');
  var buttons = figure.querySelectorAll('[data-proof-show]');
  var reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var timer = null;

  function show(state, animate) {
    figure.setAttribute('data-state', state);
    figure.classList.toggle('is-changing', !!animate && state === 'after');
    for (var i = 0; i < buttons.length; i++) {
      buttons[i].setAttribute('aria-pressed', String(buttons[i].getAttribute('data-proof-show') === state));
    }
  }

  group.hidden = false;
  group.addEventListener('click', function (event) {
    var button = event.target.closest('[data-proof-show]');
    if (!button) return;
    window.clearTimeout(timer);
    show(button.getAttribute('data-proof-show'), true);
  });

  if (reduced || !('IntersectionObserver' in window)) return;
  show('before', false);
  var observer = new IntersectionObserver(
    function (entries) {
      if (!entries[0].isIntersecting) return;
      observer.disconnect();
      timer = window.setTimeout(function () {
        show('after', true);
      }, 1400);
    },
    { threshold: 0.6 },
  );
  observer.observe(figure);
})();

// Page demos (site/partials/features.html): each [data-demo] figure steps
// through the scenes of its drawn app screen. Copy is pre-rendered per
// language at build time, so the page is fully readable without JavaScript
// — each demo then rests on its last scene, which is also where it stays for
// visitors who prefer reduced motion. The pause button satisfies WCAG 2.2.2;
// a step button shows its scene and pauses the demo there.
//
//   data-scenes  how many scenes the demo has (it rests on the last one)
//   .is-playing  the visitor wants it to play (drives the button label)
//   .is-running  it is actually advancing now (paused while off screen, in
//                a hidden tab, or behind the other demo on the stage)
//   --scene-ms   how long the current scene stays, for the step's progress rule
//
// The stage switch shows one demo at a time; the other stays hidden and
// paused.
(function () {
  // How long each scene stays on screen, in ms (index = scene number - 1).
  var DURATION = [2600, 3200, 3600, 4400, 4400];
  var reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var controls = [];

  function setUp(demo) {
    var toggle = demo.querySelector('[data-demo-toggle]');
    var count = Number(demo.getAttribute('data-scenes')) || 4;
    var scene = count;
    var timer = null;
    var wanted = !reduced;
    var visible = true;

    function go(next) {
      scene = next;
      demo.setAttribute('data-scene', String(scene));
      demo.style.setProperty('--scene-ms', DURATION[scene - 1] + 'ms');
    }

    function tick() {
      go((scene % count) + 1);
      timer = window.setTimeout(tick, DURATION[scene - 1]);
    }

    function update() {
      var run = wanted && visible && !demo.hidden && !document.hidden;
      var running = demo.classList.contains('is-running');
      if (run && !running) {
        demo.classList.add('is-running');
        tick();
      } else if (!run && running) {
        demo.classList.remove('is-running');
        window.clearTimeout(timer);
      }
      demo.classList.toggle('is-playing', wanted);
    }

    toggle.hidden = false;
    toggle.addEventListener('click', function () {
      wanted = !wanted;
      update();
    });
    demo.addEventListener('click', function (event) {
      var step = event.target.closest('[data-demo-go]');
      if (!step) return;
      wanted = false;
      update();
      go(Number(step.getAttribute('data-demo-go')));
    });
    document.addEventListener('visibilitychange', update);
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (entries) {
        visible = entries[0].isIntersecting;
        update();
      }).observe(demo);
    }
    update();
    return update;
  }

  var demos = document.querySelectorAll('[data-demo]');
  for (var i = 0; i < demos.length; i++) controls.push(setUp(demos[i]));

  var stage = document.querySelector('[data-stage]');
  var group = stage && stage.querySelector('[data-stage-switch]');
  if (!group) return;
  var buttons = group.querySelectorAll('[data-stage-show]');
  var panels = stage.querySelectorAll('[data-stage-panel]');

  function show(name) {
    for (var j = 0; j < buttons.length; j++) {
      buttons[j].setAttribute('aria-pressed', String(buttons[j].getAttribute('data-stage-show') === name));
    }
    for (var k = 0; k < panels.length; k++) {
      panels[k].hidden = panels[k].getAttribute('data-stage-panel') !== name;
    }
    for (var m = 0; m < controls.length; m++) controls[m]();
  }

  group.hidden = false;
  group.addEventListener('click', function (event) {
    var button = event.target.closest('[data-stage-show]');
    if (button) show(button.getAttribute('data-stage-show'));
  });
  show('csv');
})();
