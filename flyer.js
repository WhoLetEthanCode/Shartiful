// Flyer editor: pick or upload a photo, crop it, put text on it, flatten to one JPEG data URL.
// Real Papyrus / Comic Sans when the device has them; otherwise the free lookalikes
// Macondo and Comic Neue Bold, loaded from Google Fonts in index.html (phones lack the originals).
const FONTS = {
  papyrus: 'Papyrus, "Papyrus LET", Macondo, fantasy',
  comic: '"Comic Sans MS", "Comic Sans", "Comic Neue", cursive',
};
// Canvas text only uses fonts that are already loaded, so fetch the fallbacks before drawing.
const fontsReady = Promise.all(['bold 40px Macondo', 'bold 40px "Comic Neue"'].map(f => document.fonts.load(f).catch(() => {})));
// 30 photos from picsum.photos (Unsplash license). They allow cross-origin canvas use.
const LIBRARY = [10, 11, 13, 16, 17, 19, 25, 28, 29, 30, 35, 39, 40, 43, 46, 49, 53, 56, 57, 58, 63, 65, 68, 74, 75, 77, 82, 83, 84, 96];
const libUrl = (id, w, h) => `https://picsum.photos/id/${id}/${w}/${h}`;
const ASPECTS = { Free: 0, Square: 1, '4:5': 4 / 5, '3:2': 3 / 2, '16:9': 16 / 9 };
const OUT_MAX = 900; // longest side of the saved flyer
const MIN_CROP = 30;

function loadImg(src, cors) {
  return new Promise((res, rej) => {
    const img = new Image();
    if (cors) img.crossOrigin = 'anonymous';
    img.onload = () => res(img);
    img.onerror = () => rej(new Error('Could not load that image'));
    img.src = src;
  });
}
// Downscale big uploads so the editor stays fast.
function shrink(img, max) {
  const s = Math.min(1, max / Math.max(img.width, img.height));
  if (s === 1) return img;
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return c;
}

function flyerEditor(root, initial) {
  let src = null;          // Image or canvas
  let crop = null;         // {x,y,w,h} in source pixels
  let aspect = 0;
  let mode = 'crop';
  let texts = [];          // {text, font, size (fraction of width), color, x, y (fractions, center)}
  let picking = false;
  let drag = null;
  let touched = false;     // stays false while editing an event whose flyer the host never changes

  root.className = 'flyer';
  const render = () => {
    root.innerHTML = `
      <div class="actions flyer-src">
        <label class="btn small ghost file-btn">Upload photo<input type="file" accept="image/*" hidden></label>
        <button type="button" class="small ghost" data-act="lib">${picking ? 'Close library' : 'Pick from library'}</button>
        ${src ? '<button type="button" class="small ghost" data-act="rm">Remove</button>' : ''}
      </div>
      ${picking ? `<div class="lib">${LIBRARY.map(id => `<button type="button" data-lib="${id}" title="Photo ${id}"><img src="${libUrl(id, 200, 150)}" alt="" loading="lazy"></button>`).join('')}</div>` : ''}
      ${src ? `
      <div class="tabs">
        <button type="button" class="small ${mode === 'crop' ? '' : 'ghost'}" data-mode="crop">✂️ Crop</button>
        <button type="button" class="small ${mode === 'text' ? '' : 'ghost'}" data-mode="text">🔤 Text</button>
      </div>
      <canvas class="stage"></canvas>
      ${mode === 'crop' ? `
        <div class="actions">${Object.keys(ASPECTS).map(k => `<button type="button" class="small ${ASPECTS[k] === aspect ? '' : 'ghost'}" data-aspect="${k}">${k}</button>`).join('')}
          <button type="button" class="small ghost" data-act="reset">Reset</button></div>
        <p class="muted">Drag the box to move it, drag a corner to resize.</p>` : `
        <div class="texts">${texts.map((t, i) => `
          <div class="text-row" data-i="${i}">
            <input data-k="text" value="${esc(t.text)}" placeholder="Your text">
            <select data-k="font"><option value="papyrus" ${t.font === 'papyrus' ? 'selected' : ''}>Papyrus</option><option value="comic" ${t.font === 'comic' ? 'selected' : ''}>Comic Sans</option></select>
            <input data-k="size" type="range" min="0.03" max="0.25" step="0.005" value="${t.size}" title="Size">
            <input data-k="color" type="color" value="${t.color}" title="Color">
            <button type="button" class="small ghost" data-del="${i}" title="Delete">✕</button>
          </div>`).join('')}</div>
        <div class="actions"><button type="button" class="small ghost" data-act="addtext">+ Add text</button></div>
        <p class="muted">Drag text on the flyer to move it.</p>`}` : ''}`;
    wire();
    draw();
  };

  const stage = () => root.querySelector('.stage');

  async function setSource(p) {
    try { src = shrink(await p, 1800); } catch (e) { alert(e.message); return; }
    crop = { x: 0, y: 0, w: src.width, h: src.height };
    aspect = 0; mode = 'crop'; picking = false;
    render();
  }

  function fitAspect(a) {
    aspect = a;
    if (!a) return;
    let w = src.width, h = w / a;
    if (h > src.height) { h = src.height; w = h * a; }
    crop = { x: (src.width - w) / 2, y: (src.height - h) / 2, w, h };
  }

  function outSize() {
    const s = Math.min(1, OUT_MAX / Math.max(crop.w, crop.h));
    return [Math.round(crop.w * s), Math.round(crop.h * s)];
  }

  function drawTexts(ctx, W, H) {
    for (const t of texts) {
      if (!t.text) continue;
      const px = Math.max(8, t.size * W);
      ctx.font = `bold ${px}px ${FONTS[t.font]}`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round'; ctx.lineWidth = px * 0.14;
      ctx.strokeStyle = 'rgba(0,0,0,.65)';
      ctx.strokeText(t.text, t.x * W, t.y * H);
      ctx.fillStyle = t.color;
      ctx.fillText(t.text, t.x * W, t.y * H);
    }
  }

  function draw() {
    const c = stage();
    if (!c || !src) return;
    const ctx = c.getContext('2d');
    if (mode === 'crop') {
      const k = Math.min(1, OUT_MAX / Math.max(src.width, src.height));
      c.width = Math.round(src.width * k); c.height = Math.round(src.height * k);
      ctx.drawImage(src, 0, 0, c.width, c.height);
      const r = { x: crop.x * k, y: crop.y * k, w: crop.w * k, h: crop.h * k };
      ctx.fillStyle = 'rgba(0,0,0,.55)';
      ctx.beginPath(); ctx.rect(0, 0, c.width, c.height); ctx.rect(r.x, r.y, r.w, r.h); ctx.fill('evenodd');
      ctx.strokeStyle = '#fff'; ctx.lineWidth = Math.max(2, c.width / 300);
      ctx.strokeRect(r.x, r.y, r.w, r.h);
      const hs = handle(c);
      ctx.fillStyle = '#fff';
      for (const [hx, hy] of corners(r)) ctx.fillRect(hx - hs / 2, hy - hs / 2, hs, hs);
    } else {
      [c.width, c.height] = outSize();
      ctx.drawImage(src, crop.x, crop.y, crop.w, crop.h, 0, 0, c.width, c.height);
      drawTexts(ctx, c.width, c.height);
    }
  }

  const corners = r => [[r.x, r.y], [r.x + r.w, r.y], [r.x, r.y + r.h], [r.x + r.w, r.y + r.h]];
  // handle size in canvas pixels ≈ 22 css pixels
  const handle = c => 22 * c.width / (c.getBoundingClientRect().width || c.width);
  function toCanvas(e) {
    const c = stage(), b = c.getBoundingClientRect();
    return [(e.clientX - b.left) * c.width / b.width, (e.clientY - b.top) * c.height / b.height];
  }

  function onDown(e) {
    const c = stage(); const [px, py] = toCanvas(e);
    if (mode === 'crop') {
      const k = c.width / src.width;
      const r = { x: crop.x * k, y: crop.y * k, w: crop.w * k, h: crop.h * k };
      const hs = handle(c);
      const i = corners(r).findIndex(([hx, hy]) => Math.abs(px - hx) < hs && Math.abs(py - hy) < hs);
      if (i >= 0) {
        const [ax, ay] = corners(crop)[3 - i]; // opposite corner, source px
        drag = { type: 'resize', ax, ay, k };
      } else if (px > r.x && px < r.x + r.w && py > r.y && py < r.y + r.h) {
        drag = { type: 'move', ox: px / k - crop.x, oy: py / k - crop.y, k };
      } else return;
    } else {
      const ctx = c.getContext('2d');
      for (let i = texts.length - 1; i >= 0; i--) {
        const t = texts[i]; if (!t.text) continue;
        const sz = Math.max(8, t.size * c.width);
        ctx.font = `bold ${sz}px ${FONTS[t.font]}`;
        const w = ctx.measureText(t.text).width;
        const cx = t.x * c.width, cy = t.y * c.height;
        if (Math.abs(px - cx) < w / 2 + 10 && Math.abs(py - cy) < sz * 0.7) {
          drag = { type: 'text', i, dx: px - cx, dy: py - cy };
          break;
        }
      }
      if (!drag) return;
    }
    c.setPointerCapture(e.pointerId);
    e.preventDefault();
  }

  function onMove(e) {
    if (!drag) return;
    touched = true;
    const c = stage(); const [px, py] = toCanvas(e);
    if (drag.type === 'move') {
      crop.x = Math.min(Math.max(0, px / drag.k - drag.ox), src.width - crop.w);
      crop.y = Math.min(Math.max(0, py / drag.k - drag.oy), src.height - crop.h);
    } else if (drag.type === 'resize') {
      const { ax, ay } = drag;
      const qx = Math.min(Math.max(0, px / drag.k), src.width), qy = Math.min(Math.max(0, py / drag.k), src.height);
      const dx = qx >= ax ? 1 : -1, dy = qy >= ay ? 1 : -1;
      const maxW = dx > 0 ? src.width - ax : ax, maxH = dy > 0 ? src.height - ay : ay;
      let w = Math.max(MIN_CROP, Math.abs(qx - ax)), h = Math.max(MIN_CROP, Math.abs(qy - ay));
      if (aspect) h = w / aspect;
      if (w > maxW) { w = maxW; if (aspect) h = w / aspect; }
      if (h > maxH) { h = maxH; if (aspect) w = h * aspect; }
      crop = { x: dx > 0 ? ax : ax - w, y: dy > 0 ? ay : ay - h, w, h };
    } else {
      const t = texts[drag.i];
      t.x = Math.min(1, Math.max(0, (px - drag.dx) / c.width));
      t.y = Math.min(1, Math.max(0, (py - drag.dy) / c.height));
    }
    draw();
  }

  function wire() {
    const q = s => root.querySelector(s);
    q('input[type=file]').onchange = e => {
      const f = e.target.files[0]; if (!f) return;
      touched = true;
      const url = URL.createObjectURL(f);
      setSource(loadImg(url).finally(() => setTimeout(() => URL.revokeObjectURL(url), 0)));
    };
    root.querySelectorAll('[data-lib]').forEach(b => b.onclick = () => {
      b.classList.add('loading');
      touched = true;
      setSource(loadImg(libUrl(b.dataset.lib, 1500, 1000), true));
    });
    root.querySelectorAll('[data-act]').forEach(b => b.onclick = () => {
      const a = b.dataset.act;
      if (a === 'lib') picking = !picking; else touched = true;
      if (a === 'rm') { src = crop = null; texts = []; }
      if (a === 'reset') { crop = { x: 0, y: 0, w: src.width, h: src.height }; aspect = 0; }
      if (a === 'addtext') texts.push({ text: 'Party time', font: texts.length % 2 ? 'comic' : 'papyrus', size: 0.09, color: '#ffffff', x: 0.5, y: Math.min(0.85, 0.2 + texts.length * 0.15) });
      render();
    });
    root.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => { mode = b.dataset.mode; render(); });
    root.querySelectorAll('[data-aspect]').forEach(b => b.onclick = () => { touched = true; fitAspect(ASPECTS[b.dataset.aspect]); render(); });
    root.querySelectorAll('[data-del]').forEach(b => b.onclick = () => { touched = true; texts.splice(+b.dataset.del, 1); render(); });
    root.querySelectorAll('.text-row [data-k]').forEach(inp => inp.oninput = () => {
      touched = true;
      const t = texts[+inp.closest('.text-row').dataset.i], k = inp.dataset.k;
      t[k] = k === 'size' ? parseFloat(inp.value) : inp.value;
      draw();
    });
    const c = stage();
    if (c) {
      c.onpointerdown = onDown;
      c.onpointermove = onMove;
      c.onpointerup = c.onpointercancel = () => { drag = null; };
    }
  }

  if (initial) setSource(loadImg(initial)); else render();
  fontsReady.then(() => draw());

  return {
    // Flattened JPEG data URL, or '' when there is no image.
    // An untouched flyer is returned as-is, so saving an edit doesn't re-compress it (or drop it if it hasn't loaded yet).
    get() {
      if (!touched) return initial;
      if (!src) return '';
      const c = document.createElement('canvas');
      [c.width, c.height] = outSize();
      const ctx = c.getContext('2d');
      ctx.drawImage(src, crop.x, crop.y, crop.w, crop.h, 0, 0, c.width, c.height);
      drawTexts(ctx, c.width, c.height);
      return c.toDataURL('image/jpeg', 0.82);
    },
  };
}
