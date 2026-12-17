const cv = document.getElementById('c'), g = cv.getContext('2d', { willReadFrequently: true });
const $ = (s) => document.querySelector(s);
const COLORS = ['#1d1d1f', '#ffffff', '#e5383b', '#f3722c', '#f9c74f', '#43aa8b', '#3a86ff', '#9d4edd'];
let tool = 'pen', color = COLORS[0], hist = [], start = null, snap = null, last = null;
const clear = () => { g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); };
const push = () => { hist.push(g.getImageData(0, 0, cv.width, cv.height)); if (hist.length > 30) hist.shift(); };
const pos = (e) => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * cv.width / r.width, (e.clientY - r.top) * cv.height / r.height]; };
for (const c of COLORS) { const b = document.createElement('button'); b.className = 'sw' + (c === color ? ' on' : ''); b.style.background = c; b.setAttribute('aria-label', c); b.onclick = () => setColor(c); $('#sws').append(b); }
function setColor(c) { color = c; $('#pick').value = c; document.querySelectorAll('.sw').forEach((b) => b.classList.toggle('on', b.getAttribute('aria-label') === c)); }
$('#pick').oninput = (e) => setColor(e.target.value);
document.querySelectorAll('.tool').forEach((b) => (b.onclick = () => { tool = b.dataset.t; document.querySelectorAll('.tool').forEach((x) => x.classList.toggle('on', x === b)); }));
function stroke(a, b) { g.lineCap = g.lineJoin = 'round'; g.lineWidth = +$('#size').value; g.strokeStyle = tool === 'eraser' ? '#fff' : color; g.beginPath(); g.moveTo(...a); g.lineTo(...b); g.stroke(); }
function flood(x, y) {
  x |= 0; y |= 0;
  const img = g.getImageData(0, 0, cv.width, cv.height), d = img.data, W = cv.width, H = cv.height;
  const at = (i) => (d[i] << 24 | d[i + 1] << 16 | d[i + 2] << 8 | d[i + 3]) >>> 0;
  const target = at((y * W + x) * 4);
  const n = parseInt(color.slice(1), 16), rgba = [(n >> 16) & 255, (n >> 8) & 255, n & 255, 255];
  if (target === ((rgba[0] << 24 | rgba[1] << 16 | rgba[2] << 8 | 255) >>> 0)) return;
  const stack = [[x, y]];
  while (stack.length) {
    let [cx, cy] = stack.pop(), i = (cy * W + cx) * 4;
    while (cx >= 0 && at(i) === target) { cx--; i -= 4; }
    cx++; i += 4; let up = false, dn = false;
    while (cx < W && at(i) === target) {
      d.set(rgba, i);
      if (cy > 0) { const u = at(i - W * 4) === target; if (u && !up) stack.push([cx, cy - 1]); up = u; }
      if (cy < H - 1) { const v = at(i + W * 4) === target; if (v && !dn) stack.push([cx, cy + 1]); dn = v; }
      cx++; i += 4;
    }
  }
  g.putImageData(img, 0, 0);
}
cv.onpointerdown = (e) => {
  cv.setPointerCapture(e.pointerId); push();
  const p = pos(e);
  if (tool === 'fill') { flood(...p); return; }
  start = last = p; snap = g.getImageData(0, 0, cv.width, cv.height);
  if (tool === 'pen' || tool === 'eraser') stroke(p, p);
};
cv.onpointermove = (e) => {
  if (!start) return;
  const p = pos(e);
  if (tool === 'pen' || tool === 'eraser') { stroke(last, p); last = p; return; }
  g.putImageData(snap, 0, 0);
  if (tool === 'line') stroke(start, p);
  else { g.lineWidth = +$('#size').value; g.strokeStyle = color; g.lineJoin = 'round'; g.strokeRect(start[0], start[1], p[0] - start[0], p[1] - start[1]); }
};
cv.onpointerup = cv.onpointercancel = () => { start = null; };
$('#undo').onclick = () => { const s = hist.pop(); if (s) g.putImageData(s, 0, 0); };
$('#clear').onclick = () => { push(); clear(); };
$('#save').onclick = () => cv.toBlob((b) => nimbus.files.save('Рисунок.png', b).then((p) => p && nimbus.toast('Сохранено: ' + p.split('/').pop())), 'image/png');
async function openImage(f) {
  const url = URL.createObjectURL(f.data), img = new Image();
  img.onload = () => { push(); cv.width = Math.min(3000, img.naturalWidth); cv.height = Math.min(3000, img.naturalHeight); clear(); g.drawImage(img, 0, 0, cv.width, cv.height); URL.revokeObjectURL(url); nimbus.window.setTitle(f.name + ' — Холст'); };
  img.src = url;
}
$('#open').onclick = async () => { const [f] = await nimbus.files.open({ accept: ['image'] }); if (f) openImage(f); };
nimbus.onOpen(openImage);
addEventListener('keydown', (e) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); $('#undo').click(); } });
clear();
