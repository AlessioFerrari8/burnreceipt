/*
 * What: helpers shared by every scene, pasted by build-video.mjs into each scene's script.
 * Why: HyperFrames drops scripts outside a scene's <template>, and a scene cannot load files at
 * render time, so the code travels inline. Data enters the page only through textContent.
 */
// biome-ignore lint/correctness/noUnusedVariables: used by the scene script it is pasted into.
const BR = (() => {
  const byId = (id) => document.getElementById(id);

  const read = (id) => JSON.parse(byId(id).textContent);

  function text(id, value) {
    const el = byId(id);
    el.textContent = value ?? '';
    return el;
  }

  /** Wraps each word of el's text in a span, for word-by-word reveals. */
  function words(el) {
    const parts = (el.textContent ?? '').split(/(\s+)/);
    el.textContent = '';
    const spans = [];
    for (const part of parts) {
      if (part === '') continue;
      if (/^\s+$/.test(part)) {
        el.append(document.createTextNode(part));
        continue;
      }
      const span = document.createElement('span');
      span.className = 'br-word';
      span.textContent = part;
      el.append(span);
      spans.push(span);
    }
    return spans;
  }

  /**
   * Shrinks el from max to min px until it fits its width in at most `lines` lines; past min the
   * text is clamped unless `clamp` is false. Returns whether it fits. Runs once, before any tween.
   */
  function fitText(el, max, min, lines, clamp = true) {
    let size = max;
    // Half a line of slack: glyphs of a tight display face poke out of their line box.
    const tooBig = () => {
      const lh = Number.parseFloat(getComputedStyle(el).lineHeight) || size;
      return el.scrollWidth > el.clientWidth || el.scrollHeight > lh * (lines + 0.5);
    };
    // Words stay whole while shrinking; only at the smallest size may a long name break.
    el.style.overflowWrap = 'normal';
    el.style.fontSize = `${size}px`;
    while (size > min && tooBig()) {
      size -= 2;
      el.style.fontSize = `${size}px`;
    }
    el.style.overflowWrap = '';
    if (!tooBig()) return true;
    if (clamp) {
      el.style.display = '-webkit-box';
      el.style.webkitBoxOrient = 'vertical';
      el.style.webkitLineClamp = String(lines);
      el.style.overflow = 'hidden';
      el.style.whiteSpace = 'normal';
    }
    return false;
  }

  /** A name on one line while it stays at least `oneLine` px, else wrapped on up to `lines`. */
  function fitName(el, max, oneLine, min, lines) {
    el.style.whiteSpace = 'nowrap';
    if (fitText(el, max, oneLine, 1, false)) return;
    el.style.whiteSpace = 'normal';
    fitText(el, max, min, lines);
  }

  /** Torn paper edge: 20 px teeth, `depth` px deep, on the top and/or bottom of el. */
  function tear(el, depth, top, bottom) {
    const w = el.offsetWidth;
    const pts = [];
    for (let x = 0; x <= w; x += 10) pts.push(`${x}px ${top && (x / 10) % 2 === 0 ? depth : 0}px`);
    for (let x = w; x >= 0; x -= 10) {
      pts.push(`${x}px calc(100% - ${bottom && (x / 10) % 2 === 0 ? depth : 0}px)`);
    }
    el.style.clipPath = `polygon(${pts.join(', ')})`;
  }

  /**
   * Paints the previous scene's colour under this one and feeds the new sheet up over it, like
   * paper out of a printer. Returns the time content may start arriving.
   */
  function feed(tl, prefix, data) {
    byId(`${prefix}-under`).style.background = data.prevGround ?? data.ground;
    const sheet = byId(`${prefix}-sheet`);
    sheet.style.background = data.ground;
    tear(sheet, 16, true, false);
    if (data.prevGround === null) return 0;
    tl.fromTo(byId(`${prefix}-feed`), { y: 1960 }, { y: 0, duration: 0.55, ease: 'power3.out' }, 0);
    return 0.3;
  }

  /** Fills the sheet's header: the scene's number out of the scenes shown, "03 / 11". */
  function head(prefix, data) {
    const pad = (n) => String(n).padStart(2, '0');
    text(`${prefix}-head-n`, `${pad(data.index)} / ${pad(data.total)}`);
    return byId(`${prefix}-head`);
  }

  /** Content leaves in the last 0.25 s so the cut lands on a bare sheet of the scene's colour. */
  function leave(tl, targets, data) {
    tl.to(
      targets,
      { opacity: 0, filter: 'blur(8px)', duration: 0.2, ease: 'power3.in', stagger: 0.02 },
      data.duration - 0.28,
    );
  }

  /** Writes the frames of a count-up; the last frame is exactly the build-time string. */
  function counter(el, c) {
    const nf = new Intl.NumberFormat(c.locale, {
      useGrouping: 'always',
      minimumFractionDigits: c.digits,
      maximumFractionDigits: c.digits,
    });
    const state = { v: 0 };
    const paint = (done) => {
      el.textContent = done ? c.final : `${c.prefix}${nf.format(state.v)}${c.suffix}`;
    };
    paint(false);
    return { state, paint };
  }

  /**
   * Runs fn with every hidden ancestor of el laid out. HyperFrames keeps a scene's host hidden
   * until its slot, so text would measure 0 px wide; the swap is synchronous and never painted.
   */
  function shown(el, fn) {
    const restore = [];
    for (let node = el; node && node !== document.documentElement; node = node.parentElement) {
      if (getComputedStyle(node).display === 'none') {
        restore.push([
          node,
          node.style.getPropertyValue('display'),
          node.style.getPropertyPriority('display'),
        ]);
        node.style.setProperty('display', 'block', 'important');
      }
    }
    try {
      return fn();
    } finally {
      for (const [node, value, priority] of restore) {
        if (value) node.style.setProperty('display', value, priority);
        else node.style.removeProperty('display');
      }
    }
  }

  /** Builds a scene once its fonts are in, measuring with the scene laid out. */
  function build(prefix, fn) {
    return document.fonts.ready.then(() => shown(byId(`${prefix}-sheet`), fn));
  }

  /** Small seeded PRNG (mulberry32): decoration that is the same on every frame and render. */
  function random(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  return {
    byId,
    read,
    text,
    words,
    fitText,
    fitName,
    tear,
    feed,
    head,
    leave,
    counter,
    random,
    shown,
    build,
  };
})();
