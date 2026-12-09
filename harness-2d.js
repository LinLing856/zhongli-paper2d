// papercraft / templates / popup-2d / harness-2d.js
// The FIXED harness of a pop-up world in Canvas 2D (no WebGL): a camera pitched down into the world with a mild
// perspective, the printed ground past every edge, printed cards on hinges at their bases, raised surfaces (decks,
// ramps, roofs) drawn through the projection, cast shadows, a tilt-shift lens baked into the prints, walking over the
// walk field, and the capture hook. Keep it as it is; write your world in your own scene.js against the API below (the
// bundled scene.js is the countryside worked example). URL switches: ?capture (no hint), ?walk / ?still (walking on /
// off; walking is the default here: createHarness2D({ play: false }) turns it off), ?view=x,z,zoom (a review camera),
// ?size=1080x1920 (render exactly that many pixels, scaled to fit the window: a video or still format), ?aspect=9:16
// (the largest frame of that shape in the window), ?ss=2 (supersampled), ?closer=1.3 (a tall frame comes closer).
// Formats and what scales with them: references/formats.md.
// In your own project: copy assets/lib/ and this file, keep it as it is, and map "papercraft/" in your page's import map to
// the folder that holds lib/ (the template's index.html maps it to ../../).
//
// The projection: world (x, y, z) -> screen (CX + S k x, CY + S k (z sin p - y cos p)), k = D / (D - z cos p), z toward
// the viewer. A card point (u, v) on a card folded forward by phi lands at base - S k v cos(phi + p): a fold is a
// vertical scale of the print by cos(phi + p) (< 0: we see its kraft back). Cards fold TOWARD the viewer in 2D (the rise
// sweeps through edge-on and reads as a rotation); the farthest card lies on top of the flat stack, so it rises first.
import * as P2 from 'papercraft/lib/paperkit-2d.js';
import { FlapSpring, windSway, WalkField } from 'papercraft/lib/paper-motion.js';
import { PaperSound } from 'papercraft/lib/paper-sound.js';

/**
 * createHarness2D(options) -> H. Options (all optional): view { pitch, dist, across, focus, band, ramp, maxBlur }
 * (across: world units across the frame; tie it to the hero's share of the frame height: across ~ hero x cos(pitch) x
 * 16 / (9 x share), ~54 for a 3.2-unit hero at 8 %), light [x, y, z] toward the key, grade (a canvas filter baked into
 * prints and ground), ground (your world's plain ground colour: set it), shadow (cast-shadow colour: your world's
 * shadow hue; the default is a warm ground's umber), kraft (card backs), walk { step,
 * radius }, play (walking without ?walk), size [w, h] / aspect (number or 'w:h') (the output frame, as ?size /
 * ?aspect), subject [x, z] (what a frame narrower than 16:9 swings toward: the hero's start). The view is authored for
 * 16:9: another shape keeps the scale on its short side, a tall frame comes closer (view.closer, default 1.33 at 9:16)
 * and lifts the focus row toward ~42 % from the top (view.subjectY, -1 bottom .. 1 top), clear of a vertical
 * platform's captions (formats.md). The world is built for the frame the page opens with.
 * H: P2, g (the 2D context), proj(x, y, z) -> [sx, sy, k], view, L (unit light), flags, bounds of the visible ground
 * (zTop, zBot, halfAt(z) about frame.cx: fill inside them), frame { w, h, aspect, mag, focusY, cx, half(z) }, rnd (reseed it per section:
 * H.reseed(n)), sheet (paper), Q (print px per unit), mk(w, h), printGround(draw), piece(pts, paint, opts), decks
 * (raised surfaces), walk (WalkField), setHero(piece, { parts }), start().
 */
export function createHarness2D({ view = {}, light = [-0.7, 1.1, 0.4], grade = 'saturate(1.3) contrast(1.08)', ground = '#d9d2c2',
  shadow = '#6e3010', kraft = '#c9a77c', walk: walkOpts = { step: 0.6, radius: 0.45, speed: 7 }, play = true, size = null, aspect = null, subject = null,
  open = true } = {}) {   // open: false = the world starts as a closed, flat stack; the page calls setOpen()/rise() itself
  const T0 = performance.now();
  const Q_ = new URLSearchParams(location.search);
  const flags = { WALK: Q_.has('walk') || (play && !Q_.has('still')), NOSHADOW: Q_.has('noshadow') };   // ?noshadow: A/B the cast shadows
  if (Q_.has('capture')) document.getElementById('hint')?.remove();
  const VIEW = { pitch: 40, dist: 70, across: 54, focus: 0.55, band: 0.28, ramp: 0.3, maxBlur: 9, ...view };   // maxBlur: px for a 1080 px short side
  if (Q_.get('closer')) VIEW.closer = Number(Q_.get('closer'));
  // a review camera (?view=x,z,zoom or __papercraft.look(x, z, zoom)) moves the projection only: the world is built for a
  // fixed reference frame, so every camera sees the same world (prints keep the blur baked for the main view)
  const CAM = (() => { const v = (Q_.get('view') || '').split(',').map(Number); return { x: v[0] || 0, z: v[1] || 0, zoom: v[2] || 1 }; })();
  const sinP = Math.sin(VIEW.pitch * Math.PI / 180), cosP = Math.cos(VIEW.pitch * Math.PI / 180);
  const L = (() => { const n = Math.hypot(...light); return light.map((v) => v / n); })();

  // ---- the output frame, canvas, projection ------------------------------------------------------------------------
  // ?size=WxH (or size): exactly that many pixels, scaled to fit the window; ?aspect=W:H (or aspect): the largest frame
  // of that shape in the window; neither: the window. ?ss=2 renders at 2x for the browser to downsample.
  const SS = Math.max(1, Number(Q_.get('ss')) || 1);
  const pair = (s, re) => { const m = re.exec(String(s ?? '')); return m ? [Number(m[1]), Number(m[2])] : null; };
  const SIZE = pair(Q_.get('size'), /^(\d+)x(\d+)$/i) || size;
  const ASPECT = (() => { const p = pair(Q_.get('aspect') ?? aspect, /^([\d.]+)\s*[:x/]\s*([\d.]+)$/i); return p ? p[0] / p[1] : typeof aspect === 'number' ? aspect : null; })();
  function frameBox() {   // drawing size in device px (w x h) and its size on screen in CSS px (cw x ch)
    if (SIZE) { const k = Math.min(1, innerWidth / SIZE[0], innerHeight / SIZE[1]); return { w: SIZE[0] * SS, h: SIZE[1] * SS, cw: SIZE[0] * k, ch: SIZE[1] * k }; }
    // 触屏设备（手机/iPad）DPR 常是 3：按 3 倍光栅化等于 4 倍绘制量，屏幕才六寸，看不出差别。
    // 压到 1.75 后每帧像素少一半多；桌面仍按 2。?dpr= 可强制。
    const DPR_CAP = Number(Q_.get('dpr')) || (matchMedia('(pointer:coarse)').matches ? 1.75 : 2);
    const dpr = Math.min(devicePixelRatio || 1, DPR_CAP) * SS;
    if (ASPECT) { const cw = Math.min(innerWidth, innerHeight * ASPECT), ch = cw / ASPECT; return { w: Math.round(cw * dpr), h: Math.round(ch * dpr), cw, ch }; }
    return { w: Math.round(innerWidth * dpr), h: Math.round(innerHeight * dpr), cw: innerWidth, ch: innerHeight };
  }
  let cv = document.getElementById('c');
  if (!cv) { cv = document.createElement('canvas'); cv.id = 'c'; document.body.prepend(cv); }
  const g = cv.getContext('2d');
  // The world's frame (fixed for the build, so every later camera and resize sees the same world): authored for 16:9,
  // another shape keeps the scale on its SHORT side (a 9:16 frame is the 16:9 one turned upright, brought closer by
  // view.closer), and a narrow one swings toward the subject; a tall one lifts the focus row toward ~42 % from the top.
  const REF = 16 / 9, REF_H = 9 / 16 * VIEW.across;     // the 16:9 frame's height in world units at z = 0
  const B0 = frameBox(), A = B0.w / B0.h;
  const MAG = A < 1 ? Math.min(1 / A, Math.max(1, VIEW.closer ?? 1.33) ** (Math.log(1 / A) / Math.log(REF))) : 1;
  const FW = A >= 1 ? REF_H * A : REF_H / MAG, FH = FW / A;                         // the frame in world units at z = 0
  const LAT = Math.min(1, A / REF) * Math.min(1, FW / VIEW.across);
  const AX = subject ? subject[0] * (1 - LAT) : 0;                                   // the world x at the frame's middle
  const vF = (VIEW.focus - 0.5) * REF_H;                                             // the 16:9 focus row, world units below the middle
  const wL = Math.min(1, Math.max(0, (1 - A) / (1 - 9 / 16)));
  const FOCUS = A >= 1 ? VIEW.focus : VIEW.subjectY != null ? 0.5 - VIEW.subjectY / 2 : (0.5 + vF / FH) + (0.42 - (0.5 + vF / FH)) * wL;
  const BAND = VIEW.band * REF_H / FH, RAMP = VIEW.ramp * REF_H / FH;                 // the band keeps its size on the page
  let S = 1, CX = 0, CY = 0;                               // px per world unit at z = 0; screen position of the origin
  function resize() {
    const b = frameBox();
    cv.width = b.w; cv.height = b.h;
    Object.assign(cv.style, { position: 'absolute', width: b.cw + 'px', height: b.ch + 'px', left: (innerWidth - b.cw) / 2 + 'px', top: (innerHeight - b.ch) / 2 + 'px' });
    S = cv.width / FW; CX = cv.width / 2 - AX * S; CY = FOCUS * cv.height - vF * S;
  }
  resize();
  const depthK = (z) => VIEW.dist / (VIEW.dist - z * cosP);                            // perspective scale at depth z
  const proj = (x, y, z) => { const k = depthK(z - CAM.z) * CAM.zoom; return [CX + (x - CAM.x) * S * k, CY + ((z - CAM.z) * sinP - y * cosP) * S * k, k]; };
  const S0 = S, H0 = cv.height, SHORT0 = Math.min(cv.width, cv.height);   // prints and blurs are made once for this size; resizes just rescale them
  const BLUR = VIEW.maxBlur * (SHORT0 / 1080) * MAG;     // the band's full blur in px at this size
  // print px per unit: near the on-screen size (a big downscale rings into halos); a big frame prints finer.
  // 上限 48 的时候，一棵 4 单位的树只有 192 px 贴图，而 1280 宽的画框里它在屏幕上就是 ~200 px、
  // 高分屏上还要再翻倍 —— 等于每张卡片都被放大绘制，凑近看就是一层糊。上限提到 96，
  // 并让"屏幕需求"（S0 * 1.6）参与取大，贴图才跟得上显示尺寸。
  const Q = Math.min((VIEW.qMax || 48) * Math.max(1, SHORT0 / 1080 * MAG / Math.min(SS, 2)), Math.max(16, S0 * 1.6));
  const mk = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h)); return c; };
  const blurAt = (fy) => { const d = Math.max(0, Math.abs(fy - FOCUS) - BAND / 2); return BLUR * Math.min(1, d / RAMP); };
  const sheet = P2.paperSheet({ size: 512, color: '#fbf4e8', seed: 9 });
  // the visible ground of the frame the page opened with: fixed, so the world never depends on later resizes
  const zAt = (fy) => { const v = (fy * H0 - CY) / S0; return v * VIEW.dist / (sinP * VIEW.dist + v * cosP); };
  const zTop = zAt(0), zBot = zAt(1), halfAt = (z) => (FW / 2 + Math.abs(AX)) / depthK(z);
  const frame = { w: B0.w, h: B0.h, aspect: A, mag: MAG, focusY: FOCUS, cx: AX, half: (z) => FW / 2 / depthK(z) };   // cx: the world x at its middle; half(z): its half-width there

  // ---- the printed ground: one continuous sheet, larger than the frame --------------------------------------------
  // 地面贴图的像素密度原来硬封在 20 px/单位，而屏幕上是 50（桌面）到 65（竖屏手机）px/单位，
  // 等于整块地面被放大两三倍 —— 路沿的曲线和纸纹全成了台阶。跟着 Q 走，封顶 30。
  const GX0 = -Math.ceil(halfAt(zTop) + 40), GX1 = -GX0, GZ0 = Math.floor(zTop - 70), GZ1 = Math.ceil(zBot + 6), GQ = Math.min(30, Math.max(14, Q * 0.6));
  let groundSheet = null, groundLayer = null;
  /**
   * printGround(draw): draw(t) paints the ground sheet with t = { x (2D context, sheet px), W, H, GQ (px per unit), X(wx),
   * Z(wz) (world -> sheet px), GX0, GX1, GZ0, GZ1 (its bounds), ribbon(fx, w, colour, wobble) (a band along x = fx(z)),
   * line(pts, w, colour) (a band along any polyline [[x, z], ...], e.g. P2.pathLine(ctrl).pts: paths that run across
   * the view), washes(colours), drifts(fn) (marks gathered in drifts) }. Then the paper is multiplied in.
   */
  function printGround(draw, { seed = 31 } = {}) {
    const rnd = P2.rng(seed);
    const c = mk((GX1 - GX0) * GQ, (GZ1 - GZ0) * GQ), x = c.getContext('2d'), W = c.width, H = c.height;
    const X = (wx) => (wx - GX0) * GQ, Z = (wz) => (wz - GZ0) * GQ;
    x.fillStyle = ground; x.fillRect(0, 0, W, H);
    const washes = (cols) => {
      for (const [n, r0, r1, a] of [[50, 8, 20, 0.3], [180, 2.5, 7, 0.2], [600, 0.5, 1.6, 0.12]]) for (let i = 0; i < n; i++) {
        const px = rnd() * W, py = rnd() * H, r = (r0 + rnd() * (r1 - r0)) * GQ, col = cols[Math.floor(rnd() * cols.length)];
        const gr = x.createRadialGradient(px, py, 0, px, py, r);
        gr.addColorStop(0, P2.rgba(col, a * 0.6)); gr.addColorStop(0.78, P2.rgba(col, a)); gr.addColorStop(0.9, P2.rgba(P2.shade(col, -0.15), a * 1.2)); gr.addColorStop(1, P2.rgba(col, 0));
        x.fillStyle = gr; x.fillRect(px - r, py - r, 2 * r, 2 * r);
      }
    };
    const ribbon = (fx, w, col, wob = 0) => { x.strokeStyle = col; x.lineWidth = w * GQ; x.lineCap = x.lineJoin = 'round'; x.beginPath(); for (let z = GZ0; z <= GZ1; z += 0.5) (z === GZ0 ? x.moveTo : x.lineTo).call(x, X(fx(z) + wob * Math.sin(z * 1.1 + w)), Z(z)); x.stroke(); };
    const line = (pts, w, col) => { x.strokeStyle = col; x.lineWidth = w * GQ; x.lineCap = x.lineJoin = 'round'; x.beginPath(); pts.forEach(([wx, wz], i) => (i ? x.lineTo(X(wx), Z(wz)) : x.moveTo(X(wx), Z(wz)))); x.stroke(); };
    const drifts = (fn, { n = 14000, inside = 0.55, outside = 0.02, threshold = 0.6 } = {}) => {   // sparse and clustered: an even sprinkle reads as a stamp
      const mask = P2.tileNoise(128, 7, rnd), at = (px, py) => mask[(Math.floor(py / H * 128) & 127) * 128 + (Math.floor(px / W * 128) & 127)];
      for (let k = 0; k < n; k++) { const px = rnd() * W, py = rnd() * H; if (rnd() > (at(px, py) > threshold ? inside : outside)) continue; fn(px, py); }
    };
    draw({ x, W, H, GQ, X, Z, GX0, GX1, GZ0, GZ1, rnd, washes, ribbon, line, drifts });
    x.globalCompositeOperation = 'multiply'; x.fillStyle = x.createPattern(sheet, 'repeat'); x.fillRect(0, 0, W, H);
    // the grade is baked ONCE into the sheet: a per-strip canvas filter would cost more than the whole projection
    const fc = mk(W, H), fx = fc.getContext('2d'); fx.filter = grade + ' brightness(0.93)'; fx.drawImage(c, 0, 0); fx.filter = 'none';
    groundSheet = fc; groundLayer = null;
  }
  // The camera walks in this world, so the ground cannot be baked into one layer (that would rebuild the whole sheet
  // every frame and drop the frame rate). It is projected straight onto the page each frame — but the strips are cut in
  // SCREEN rows, not in depth: cutting by z threw most of the strips outside the frame, so the ones you could see were
  // ~15 px tall and anything off the centre line (the river, above all) stepped sideways at every seam.
  function groundZAt(ys) {                    // inverse of proj() on the ground plane, for the live camera
    const u = (ys - CY) / (S * CAM.zoom), D = VIEW.dist, den = sinP * D + u * cosP;
    return Math.abs(den) < 1e-6 ? NaN : u * D / den + CAM.z;
  }
  function buildGroundLayer() {
    const x = g;
    x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1;
    x.fillStyle = ground; x.fillRect(0, 0, cv.width, cv.height);
    if (groundSheet) {
      x.imageSmoothingQuality = 'medium';
      const STEP = Math.max(2, Math.round(cv.height / 300)), sh = groundSheet.height, sw = groundSheet.width;
      for (let y0 = 0; y0 < cv.height; y0 += STEP) {
        const y1 = Math.min(cv.height, y0 + STEP);
        const za = groundZAt(y0), zb = groundZAt(y1);   // y grows toward the camera, so za < zb
        if (!isFinite(za) || !isFinite(zb)) continue;
        const s0 = (za - GZ0) * GQ, s1 = (zb - GZ0) * GQ;
        if (s1 <= 0 || s0 >= sh) continue;
        const k = depthK((za + zb) / 2 - CAM.z) * CAM.zoom;   // one scale per screen row: perspective out of affine draws
        x.drawImage(groundSheet, 0, s0, sw, s1 - s0, CX + (GX0 - CAM.x) * S * k, y0 - 0.5, (GX1 - GX0) * S * k, y1 - y0 + 1);
      }
    }
    groundLayer = c0();                       // a token: the page was drawn, nothing left to rebuild
  }
  const c0 = () => ({ width: cv.width, height: cv.height });

  // ---- pieces: printed card + sprites (blurred print, shade mask, kraft back, soft shadow) ------------------------
  let rnd = P2.rng(31);
  const pieces = [];
  // raised surfaces drawn through the projection (decks, ramps, landings, roofs, walls): each { z, draw(), shadow() }.
  // z: its key in the depth order (a deck's FAR edge, its NEAR edge if it stands higher than what is beside it); draw()
  // draws it (P2.drawDeck2D / P2.drawSurface2D with H.g and H.proj), shadow() casts its shadow on the page (optional).
  // render() inserts every one among the depth-sorted cards: add as many as your world has.
  const decks = [];
  /**
   * piece(pts, paint, opts) prints a card and stands it on a hinge at its base. opts: x, z, y (a raised base: a deck's
   * height), yaw (a small turn about the hinge), sway (wind, 0-1), seed, slotted (a slotted tree: a narrow crossed spine;
   * keep the spine plain, a busy crown squeezed reads as a striped pole), sharp (no baked blur: cards that MOVE), holes
   * (outlines cut through the card, rimmed like its outline), float (never touches the ground: no shadow, no contact
   * pool), bob (world units: a floating piece bobs on the water), reflect (a faint dark mirrored silhouette under a floating piece; prefer printed reflection marks on the water).
   */
  if (Q_.has('prof')) window.__prof = { print: 0, tiers: 0, shadow: 0, n: 0 };
  const PROF = window.__prof;
  if (Q_.has('prdbg')) { window.__PRDBG = 1; window.__prDebug = []; }
  const now = () => performance.now();
  function piece(pts, paint, { x = 0, z = 0, y = 0, seed = pieces.length * 7 + 3, sway = 0, yaw = 0, slotted = false, sharp = false, holes = null, float = false, bob = 0, reflect = false, noRim = false, ppu = 0, noPaper = false, inkEdge = false, hidden = false, noShadow = false, thickness = 0, edgeColor = null, tooth = 0.45, scale = 1, dk = 0, lite = false } = {}) {
    const _t0 = PROF ? now() : 0;
    const pr = P2.printCard(pts, { pxPerUnit: ppu || Q, sheet: noPaper ? null : sheet, seed, holes, tooth, paint: (P) => {
      paint(P);
      // a photo-sprite card: no paper core, only a thin dark ink line inside the cut (never a pale band)
      // the die-cut bevel: a dark line right at the cut (the board's thickness) + a pale highlight INSIDE it, only
      // on the edges facing the key. This is paperkit's own cut-edge grammar; an offset silhouette outside the cut
      // always reads as a sticker's white border instead.
      if (inkEdge) P.rim({ width: 0.012 * P.box.h, alpha: 0.6, light: [-0.55, 0.83] });
      else {
        P.draw((gg) => { const gr = gg.createLinearGradient(0, P.box.y0, 0, P.box.y0 + 0.4); gr.addColorStop(0, 'rgba(60,34,14,0.14)'); gr.addColorStop(1, 'rgba(60,34,14,0)'); gg.fillStyle = gr; gg.fillRect(P.box.x0 - 1, P.box.y0 - 1, P.box.w + 2, 1.4); });
        // 切边倒角：width 是受光侧那条浅色的最大宽度（形状单位）。原来给的是 0.08（卡片高度的 8%），
        // 于是每棵树都镶了一圈奶油色宽边 —— 整片景像“贴纸拼的”主要就是它。
        // 浅色芯纸带彻底去掉：放大看它一直是那道「贴纸白边」的来源，收到零点几像素等于没有。
        // 体积交给形体内渐变 + 贴地投影 + 插槽暗缝，不交给描边。
        if (!noRim) P.rim({ width: 0.0015 * P.box.h, alpha: 0.62, darkWidth: 1.5 * P.px, skip: (x0, y0, x1, y1) => Math.abs(y0 - P.box.y0) < 1e-6 && Math.abs(y1 - P.box.y0) < 1e-6 }); // the base is a fold: no edge
      }
    } });
    if (PROF) { PROF.print += now() - _t0; PROF.n++; }
    const _t1 = PROF ? now() : 0;
    if (window.__PRDBG) window.__prDebug.push([pts.length, pr.canvas.width, pr.canvas.height, pr.canvas.getContext('2d').getImageData(1,1,1,1).data[3]]);
    const q = pr.pxPerUnit, box = pr.box, [, by0, k0] = proj(x, 0, z);
    // 形体内明暗：纸雕的单张卡片之所以看起来有体积，靠的不是描边而是"左亮右暗"这一道横向渐变。
    // countryside 的画家们给的是竖向渐变（上亮下暗），树冠因此还是平的圆片；这里在贴图上再压一道
    // 沿光向的横向渐变（source-atop 只落在画面内），叶子就"鼓"起来了。做在印刷期，运行时零成本。
    { const c = pr.canvas.getContext('2d'); c.globalCompositeOperation = 'source-atop';
      const lg = c.createLinearGradient(0, 0, pr.canvas.width, pr.canvas.height * 0.55);
      lg.addColorStop(0, 'rgba(255,246,222,0.055)'); lg.addColorStop(0.45, 'rgba(255,255,255,0)'); lg.addColorStop(1, 'rgba(38,20,6,0.20)');
      c.fillStyle = lg; c.fillRect(0, 0, pr.canvas.width, pr.canvas.height); c.globalCompositeOperation = 'source-over'; }
    const fy = (by0 - box.h * 0.5 * cosP * S0 * k0) / H0;                        // the card's middle, as a fraction of the frame
    // lite：贴地小件（草/花/蘑菇/灌木）专属的轻量印刷。这些东西在屏幕上只有 30~60 px 高，
    // 完整流程却要给每片额外开 3 张全尺寸画布（景深垫边、暗断面、背面芯纸），
    // 而这些纸片连起来有九百多张 —— 手机上"剪纸"剪半分钟，账基本都记在这里。
    // 一张印好的卡 + 一道调色就够了：断面和背面在 40 px 上一律读不出来。
    const blur = (sharp || lite) ? 0 : blurAt(fy) * q / (S0 * k0);
    const pad = lite ? 0 : Math.ceil(blur * 2 + 4);              // lite 不需要给模糊留垫边
    const img = mk(pr.canvas.width + 2 * pad, pr.canvas.height + 2 * pad);
    // 每张卡带一点自己的明度（黄金比散布，不会两棵相邻的树一模一样）：一片林子才不像贴了同一张壁纸
    const tone = (1.0 + ((seed * 0.6180339887) % 1) * 0.06).toFixed(3);
    // 调色（saturate / contrast + 明度）对 lite 也要过 —— 草花灌木占了场地九成，过了这道
    // 才和烤了 grade 的地面同调；不过的话整片草地会发白、发灰，像褪色贴纸。
    // 曾经怀疑"滤镜把轮廓外的透明像素填成不透明白框"，隔离测试否掉了：40×40 的画布过
    // saturate/contrast/blur(0px) 之后角落仍是 (0,0,0,0)。白框的真因是别的（见下面 back 的注释）。
    // lite 省的是"景深垫边 / 暗断面 / 背面芯纸"这三张画布，不是这道滤镜。
    // lite 的调色是有选择地过的：草叶只有二十来像素高，过一遍 filter 只换来一点看不出差别的饱和；
    // 而这一道 filter 的单张成本是固定的（要为每张卡开一次离屏），九百多张叠起来就是两三秒。
    // 所以只给"读得出颜色"的大件（灌木、成丛的草）过调色，小件保持原样 —— 草地上那一层小东西
    // 本来就是纸色底 + 一点绿，缺的不是饱和度。
    const gradeLite = lite ? (pr.canvas.width * pr.canvas.height > 2200) : true;
    if (gradeLite) { const c = img.getContext('2d'); c.filter = (blur > 0.4 ? `blur(${blur}px) ` : '') + grade + ` brightness(${tone})`; c.drawImage(pr.canvas, pad, pad); c.filter = 'none'; }
    else img.getContext('2d').drawImage(pr.canvas, pad, pad);
    const tint = (src, col) => { const c = mk(src.width, src.height), xx = c.getContext('2d'); xx.drawImage(src, 0, 0); xx.globalCompositeOperation = 'source-in'; xx.fillStyle = col; xx.fillRect(0, 0, c.width, c.height); return c; };
    const dark = lite ? null : tint(img, '#2a1608');
    // 注意：lite 的 back 必须留空。曾经写成 back = img 想省一张画布，结果下面这道
    // "背面铺纸 + destination-in" 会画在 img 自己身上 —— 同一张画布边读边写，
    // 出来是彻底透明的空卡（整片草地消失，只剩影子）。
    const back = lite ? null : tint(img, P2.mix(pr.mean || kraft, kraft, 0.6));
    if (back) { const xx = back.getContext('2d'); xx.globalCompositeOperation = 'multiply'; xx.fillStyle = xx.createPattern(sheet, 'repeat'); xx.fillRect(0, 0, back.width, back.height); xx.globalCompositeOperation = 'destination-in'; xx.drawImage(img, 0, 0); }
    // thickness: the card's cut cross-section, as its own silhouette in a paperboard tone (a paper's CORE is lighter
    // than the print on it — the classic die-cut-card cue). render() slides it toward the camera side before the face.
    const edge = thickness > 0 ? tint(img, edgeColor || P2.mix(pr.mean || kraft, '#dcbf90', 0.6)) : null;
    // 投影的清晰度决定了"站在纸上"还是"浮在纸上"。曾经糊到 5% 卡高，一棵树的影子在 1x 下摊成
    // 11 px 的灰雾，读成"污渍"；收到 2% 卡高 ≈ 2~3 px 才既有轮廓又带柔边。
    // 再细一档（1.4%）是因为光位改成了侧后上方，影子变长变实，边缘需要更利落才不会糊成一摊泥。
    const sb = Math.max(0.8, 0.0058 * box.h * q / 2) + blur / 5, sp = Math.ceil(sb * 2 + 3);
    // noShadow 的纸片（贴地的草、花、蘑菇）永远不画投影，那张模糊剪影也就不必印 ——
    // 省掉一次 per-piece 的 blur 滤镜。场地里这类贴地小件有六百多张，加起来就是一两秒。
    if (PROF) PROF.tiers += now() - _t1;
    const _t2 = PROF ? now() : 0;
    let shadowImg = null;
    if (!noShadow) {
      shadowImg = mk(pr.canvas.width / 2 + 2 * sp, pr.canvas.height / 2 + 2 * sp);
      const xx = shadowImg.getContext('2d'); xx.filter = `blur(${sb}px)`; xx.drawImage(pr.canvas, sp, sp, pr.canvas.width / 2, pr.canvas.height / 2); xx.filter = 'none'; xx.globalCompositeOperation = 'source-in'; xx.fillStyle = shadow; xx.fillRect(0, 0, shadowImg.width, shadowImg.height);
      // 影子要"从脚边摊开"：贴着底边最实，越往远端越淡。图像的 v=0 是卡片的顶，
      // 也就是影子离物件最远的那一端 —— 在那里削掉一半不透明度，影子才不会读成一块贴在地上的灰板。
      xx.globalCompositeOperation = 'destination-in';
      const fg = xx.createLinearGradient(0, 0, 0, shadowImg.height);
      fg.addColorStop(0, 'rgba(0,0,0,0.30)'); fg.addColorStop(0.5, 'rgba(0,0,0,0.74)'); fg.addColorStop(1, 'rgba(0,0,0,1)');
      xx.fillStyle = fg; xx.fillRect(0, 0, shadowImg.width, shadowImg.height);
      xx.globalCompositeOperation = 'source-over';
    }
    if (PROF) PROF.shadow += now() - _t2;
    const p = { id: pieces.length, x, z, y, box, q, pad, img, dark, back, edge, thick: thickness, shadow: shadowImg, sp, sway, slotted, yaw, float, bob, reflect, cy: Math.cos(yaw), jit: rnd() * 0.04, hidden, noShadow, sc: scale, dk,
      spring: new FlapSpring({ p: 0, size: Math.min(1, box.h / 12) }), wait: 0, pending: false };
    pieces.push(p);
    return p;
  }

  // ---- walking: the hero piece (and its doll parts) over the walk field ---------------------------------------------
  const walk = new WalkField(walkOpts);
  let hero = null, HERO0 = [0, 0];
  /** setHero(piece, { parts, step }): parts = [{ p: piece, dx, dy, dz, leg }]: puppet cards that follow the body card
   *  (x offsets mirror when he turns) and rise with its spring; leg: 0 | 1 marks a leg card that steps (step = the step
   *  length in world units: short doll legs take short steps). */
  function setHero(h, { parts = [], step = 0.9 } = {}) {
    hero = h; hero.parts = parts; hero.step = step; hero.flip = 1; hero.face = 1; hero.walked = 0; hero.gait = 0; hero.y = hero.y || 0;
    for (const d of parts) d.p.rider = hero;
    HERO0 = [hero.x, hero.z];
  }
  const keys = new Set();
  let steering = null;
  function walkHero(dt) {
    let ix = 0, iz = 0;
    if (keys.has('arrowleft') || keys.has('a')) ix -= 1; if (keys.has('arrowright') || keys.has('d')) ix += 1;
    if (keys.has('arrowup') || keys.has('w')) iz -= 1; if (keys.has('arrowdown') || keys.has('s')) iz += 1;
    if (steering) [ix, iz] = steering;                        // steer(x, z): a scripted stick (a video along a route)
    const x0 = hero.x, z0 = hero.z;
    if (ix || iz) { const k = (walkOpts.speed ?? 7) * dt / Math.hypot(ix, iz); walk.move(hero, ix * k, iz * k); if (ix) hero.face = Math.sign(ix); }
    const d = Math.hypot(hero.x - x0, hero.z - z0); hero.walked += d; hero.gait += ((d > 1e-4 ? 1 : 0) - hero.gait) * (1 - Math.exp(-dt * 10));
  }
  // turning flips the cards with a cut at the midpoint (never edge-on: |scale| jumps from 0.3 to -0.3)
  function turnHero(dt) {
    hero.flip += (hero.face - hero.flip) * (1 - Math.exp(-dt * 16));
    if (Math.abs(hero.flip) < 0.3 && Math.sign(hero.flip) !== hero.face) hero.flip = 0.3 * hero.face;
  }

  // ---- drawing ------------------------------------------------------------------------------------------------------
  let t = 0;
  const wrap = (d) => Math.max(0, (d + 0.3) / 1.3);
  const pool = (() => { const c = mk(64, 64), x = c.getContext('2d'), gr = x.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, P2.rgba(shadow, 0.9)); gr.addColorStop(0.55, P2.rgba(shadow, 0.45)); gr.addColorStop(1, P2.rgba(shadow, 0)); x.fillStyle = gr; x.fillRect(0, 0, 64, 64); return c; })();
  function drawShadow(s) {               // a card's silhouette projected along the light onto the surface it stands on
    const { p, phi } = s, open01 = Math.min(1, Math.max(0, p.spring.p)); if (open01 < 0.02) return;
    // 影子落在纸面上：底座可能被 y 抬高一截（台地上的道具），影子不能跟着飞到半空
    const [bx, by] = p.y ? proj(p.x, 0, p.z) : [s.bx, s.by];
    // 影子就是剪影沿光向投在纸面上，一个精确的仿射映射。别改成"贴身投影"：立着的卡片一贴身，
    // 影子会在底座左侧和树冠右侧同时露出来，整棵树立马镶一圈灰边（试过，很难看）。
    // 关键的一点：光必须带"纵深分量"（L[2] 明显不为 0）。光若几乎垂直，影子在地面上就只剩一条
    // 沿 x 的细线 —— 屏幕上一看就是一道横杠，完全不像影子（调了半天"没有立体感"的真凶）。
    // 给到 ~54° 侧后上方，影子朝镜头的方向摊开，才在画面里占得住一块面积。
    const a = -Math.cos(phi) * L[0] / L[1], bz = Math.sin(phi) - Math.cos(phi) * L[2] / L[1];
    const qs = p.q / 2, sp = p.sp, { box } = p, Sk = s.s, f = p.flip ?? 1;
    const A = Sk * p.cy * f / qs, Cc = -Sk * a / qs, Dd = -Sk * sinP * bz / qs;
    g.globalAlpha = 0.56 * open01;
    g.setTransform(A, 0, Cc, Dd, bx + Sk * p.cy * f * box.x0 + Sk * a * box.y1 - sp * A - sp * Cc, by + Sk * sinP * bz * box.y1 - sp * Dd);
    g.drawImage(p.shadow, 0, 0);
  }
  function drawSlot(s) {                 // a slotted card is pushed through a cut in the sheet: a short dark slit at its foot
    const { p, s: Sk, bx, by } = s, o = Math.min(1, Math.max(0, p.spring.p)); if (o < 0.05 || !p.slotted || p.float) return;
    const w = p.box.w * Sk * p.cy * 0.30, h = Math.max(1.5, 0.045 * Sk * sinP);
    g.setTransform(w, 0, 0, h, bx + Sk * p.cy * (p.box.x0 + p.box.x1) / 2, by + 0.5); g.globalAlpha = 0.30 * o;
    g.drawImage(pool, -1, -1, 2, 2);
  }
  function drawContact(s) {              // every standing piece visibly touches what it stands on
    const o = Math.min(1, Math.max(0, s.p.spring.p)); if (o < 0.05) return;
    // 接地影要窄、要深：原来 0.52 宽 + 0.4 高的一摊，比投影还显眼，读成"地上有块脏"。
    // 但也不能窄到看不见 —— 0.22 高时它只从卡片底边露出 2 px，等于没有。加宽到 0.48、
    // 中心下移 0.12h，让这摊暗色落真正落在"脚边"，而不是被卡片自己盖住。
    const w = s.p.box.w * s.s * s.p.cy * 0.48, h = Math.max(2.4, 0.30 * s.s * sinP), cx = s.bx + s.s * s.p.cy * (s.p.box.x0 + s.p.box.x1) / 2 + w * 0.1;
    g.setTransform(w, 0, 0, h, cx, s.by + h * 0.12); g.globalAlpha = 0.70 * o; g.drawImage(pool, -1, -1, 2, 2);
  }
  function drawReflection(s) {           // a darker mirrored copy below the base, on the water
    const { p, k, bx, by } = s, o = Math.min(1, Math.max(0, p.spring.p)); if (o < 0.05 || k <= 0) return;
    const { box, q, pad } = p, Sk = s.s, sx = Sk * p.cy * (p.flip ?? 1);
    g.globalAlpha = 0.22 * o;
    g.setTransform(sx / q, 0, 0, -k * Sk * 0.7 / q, bx + sx * box.x0 - pad * sx / q, by + k * Sk * 0.7 * box.y1 + k * pad * Sk * 0.7 / q);
    if (p.dark) g.drawImage(p.dark, 0, 0);
  }
  function render() {
    g.setTransform(1, 0, 0, 1, 0, 0); g.imageSmoothingQuality = 'medium'; // 'high' rings into pale halos on cut edges
    buildGroundLayer();                                                    // projects the sheet straight onto the page
    const st = pieces.filter((p) => !p.hidden).map((p) => {
      // 风摆是"叶片在抖"，不是"整张卡翻过去"。振幅按 1.4*sway 给，最大 0.84 rad（48°），
      // 叠上 40° 俯角之后 k = cos(phi + pitch) 会越过 0 —— 那一瞬间整张卡翻到背面，
      // 一片林子会突然变成一排浅米色的纸背（看着像整片树"糊掉"了，其实是一帧里翻过去了）。
      // 夹到 ±0.5 rad：依然摇得很明显，但 k 永远为正、永远只看正面。
      const sway = p.sway ? Math.max(-0.5, Math.min(0.5, windSway(t, p.x, p.z, { amp: 1.4 * p.sway, heroHeight: 3.2 }))) : 0;
      const phi = (1 - p.spring.p) * Math.PI / 2 + sway * Math.min(1, p.spring.p); // 0 standing, PI/2 lying forward face down
      const y = (p.y || 0) + (p.bob ? Math.sin(t * 1.3 + p.jit * 150) * p.bob : 0);
      const [bx, by, k] = proj(p.x, y, p.z);
      const dz = Math.abs(p.z - (hero ? hero.z : 0));
      const hz = Math.min(0.26, Math.max(0, (dz - 9) / 26) * 0.26);           // 空气透视：原来 5 单位就开始起雾、满档 0.5，整片林子被糊成一层米色纱
      return { p, phi, k: Math.cos(phi + VIEW.pitch * Math.PI / 180), bx, by, s: S * k, hz };
    }).filter((s) => {   // off-screen cull: a walkable route is far longer than one frame, so most cards never draw
      if (s.s <= 0.5) return false;   // behind the camera or degenerate projection: s.k is the FOLD cosine, not a depth
      const SC = s.p.sc || 1, w = s.p.box.w * s.s * SC * 2.2 + 40, h = s.p.box.h * s.s * SC * 2.4 + 60;
      return s.bx > -w && s.bx < cv.width + w && s.by > -h && s.by < cv.height + h;
    });
    // shadows first, for everything standing on the page: each card's silhouette projected along the light (an affine
    // map of the print), then a contact pool. Pieces standing on a raised deck cast theirs right before they are drawn.
    for (const s of st) if (s.p.reflect) drawReflection(s);
    if (!flags.NOSHADOW) for (const s of st) if (!s.p.float && !s.p.noShadow) drawShadow(s);
    for (const s of st) if (!(s.p.y > 0.01) && !s.p.float) { drawContact(s); drawSlot(s); }
    g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1;
    for (const d of decks) if (d.shadow) { g.save(); d.shadow(); g.restore(); g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; }
    // flat-stack order: cards still lying forward (k <= 0) first, nearest at the bottom; then standing cards far to
    // near; every raised surface is a draw item at its key: after the cards behind it, before the cards standing on it
    const flat = st.filter((s) => s.k <= 0).sort((a, b) => b.p.z - a.p.z), up = st.filter((s) => s.k > 0).sort((a, b) => a.p.z - b.p.z);
    const order = [...flat, ...up];
    for (const d of decks) { const at = order.findIndex((s) => !s.deck && s.k > 0 && s.p.z > d.z + 1e-3); order.splice(at < 0 ? order.length : at, 0, { deck: d }); }
    for (const s of order) {
      if (s.deck) { g.save(); s.deck.draw(); g.restore(); g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; continue; }
      if (s.p.y > 0.01 && !s.p.float) { drawContact(s); g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; }
      const { p, phi, k, bx, by } = s, { box, q, pad } = p, Sk = s.s, sx = Sk * p.cy * (p.flip ?? 1);
      if (Math.abs(k) < 0.004) continue;                                                 // exactly edge-on: nothing to see
      const front = k > 0 || p.spring.p > 0.72, nL = front ? -Math.sin(phi) * L[1] + Math.cos(phi) * L[2] * p.cy - Math.sin(p.yaw) * L[0] : Math.sin(phi) * L[1] - Math.cos(phi) * L[2];
      // 主光是"从画面后上方压下来"的：影子朝镜头方向落，才看得见、才像立在纸上。
      // 代价是卡片正面变成背光，所以底光抬到 0.70 补回来 —— 这是插画的老办法，物理上不严谨但读得对。
      const lit = Math.min(1, 0.70 + 0.28 * wrap(nL) + 0.12 * Math.max(0, k));             // key + a fill from the camera side
      const SC = p.sc || 1;
      const draw = (scaleX, darkK) => {
        g.setTransform(sx * scaleX * SC / q, 0, 0, k * Sk * SC / q,
          bx + (sx * scaleX * box.x0 - pad * sx * scaleX / q) * SC, by + (-k * Sk * box.y1 - k * pad * Sk / q) * SC);
        const im = front ? p.img : (p.back || p.img);
        g.drawImage(im, 0, 0);
        const a = Math.min(0.95, (1 - lit) * 0.9 + darkK + (p.dk || 0)); if (p.dark && a > 0.005) { g.globalAlpha = a; g.drawImage(p.dark, 0, 0); g.globalAlpha = 1; }
        // 距离雾：按自身 alpha 叠一层纸色（source-atop 只落在卡片上，不会糊到地面）
        if (s.hz > 0.012) { g.globalCompositeOperation = 'source-atop'; g.fillStyle = `rgba(241,231,208,${s.hz})`; g.fillRect(0, 0, im.width, im.height); g.globalCompositeOperation = 'source-over'; }
      };
      // 纸板厚度 —— 卡片不是贴在纸面上的一张画，而是一块立在纸上的板。厚度沿 z（进深），投影到屏幕上分成两条
      // 很窄的切边断面，两条都是"同一个剪影沿厚度方向平移后的差集"，所以露出来的永远只是沿着轮廓的一弯月牙：
      //  ① 板顶：进深压缩成 sinP，于是从轮廓上沿露出一条芯纸色的弧；
      //  ② 内侧：相机在中轴上，越靠画面边的板子越能看见它朝向中轴的那一面，宽度 ∝ 偏轴量（画面中央几乎为零）。
      // 这两条合起来就是真实的"透视切边"：中间的板子看不出厚度、边上的看得出来 —— 外扩一圈描边永远做不到这点，
      // 那样只会读成白边/边框。
      const open01 = Math.min(1, Math.max(0, p.spring.p));
      if (p.edge && front && open01 > 0.03) {
        const th = p.thick * Sk * open01;
        if (th > 0.45) {
          const blit = (im, ox, oy) => {
            g.setTransform(sx / q, 0, 0, k * Sk / q, bx + sx * box.x0 - pad * sx / q + ox, by - k * Sk * box.y1 - k * pad * Sk / q + oy);
            g.drawImage(im, 0, 0);
          };
          const ux = Math.max(-1, Math.min(1, (bx - cv.width * 0.5) / (cv.width * 0.5)));   // 偏轴量 -1..1
          // 只用暗色断面。浅色芯纸那弯月牙不论多细都会读成"白边"，这一点反复验证过了。
          if (p.dark) { g.globalAlpha = 0.55; blit(p.dark, -th * 0.6 * ux, -th * sinP); }
          g.globalAlpha = 1;
        }
      }
      draw(1, 0);
      if (p.slotted && front && k > 0.2) draw(0.16, 0.22);                               // the crossed half of a slotted tree
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
    const vg = g.createRadialGradient(cv.width / 2, cv.height / 2, cv.height * 0.45, cv.width / 2, cv.height / 2, cv.height);
    vg.addColorStop(0, 'rgba(42,23,11,0)'); vg.addColorStop(1, 'rgba(42,23,11,0.08)'); g.fillStyle = vg; g.fillRect(0, 0, cv.width, cv.height);
  }

  // ---- motion, input, loop, capture hook -------------------------------------------------------------------------------
  const H = { P2, g, proj, view: VIEW, L, flags, zTop, zBot, zAt, halfAt, frame, sheet, Q, mk, grade, printGround, piece, decks, walk, setHero, start,
    get rnd() { return rnd; }, reseed: (n) => { rnd = P2.rng(n); return rnd; }, get hero() { return hero; } };

  function start() {
    if (!hero) throw new Error('papercraft harness-2d: call H.setHero(piece, { parts }) before H.start()');
    const sound = new PaperSound();
    let open = false;
    const zMin = Math.min(...pieces.map((p) => p.z)), zMax = Math.max(...pieces.map((p) => p.z));
    function setOpen(o) {
      open = o;
      for (const p of pieces) { // forward folds: the farthest card lies on top of the flat stack, so it rises first
        if (p.rider) continue;
        const k = (p.z - zMin) / Math.max(1e-6, zMax - zMin);
        p.up = o; p.wait = 0.15 + (o ? k * 1.1 : (1 - k) * 0.6) + p.jit; p.pending = true;
      }
    }
    /** rise(piece, up, wait): one card folds on its own hinge, with the same paper sound as the opening wave.
     *  A page that unfolds the world by proximity (rather than all at once) drives this per card. */
    function rise(p, up, wait = 0) { if (p.rider || p.up === up) { if (p.pending && p.up === up) p.wait = Math.min(p.wait, wait); return; } p.up = up; p.wait = wait; p.pending = true; }
    if (flags.WALK) {
      addEventListener('keydown', (e) => { keys.add(e.key.toLowerCase()); if (e.key.startsWith('Arrow')) e.preventDefault(); });
      addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
    }
    function update(dt) {
      t += dt;
      if (flags.WALK) walkHero(dt);
      turnHero(dt);
      // the stride (motion.md section 8), as x offsets of the leg cards: in the stance the offset runs back LINEARLY with
      // the distance walked, so the planted foot stays put; in the swing it eases forward with a smoothstep
      const ph = hero.walked / hero.step, phase = (u) => (u >= 1 ? 3 - 2 * u : 2 * (u * u * (3 - 2 * u)) - 1);
      const legX = [0, 1].map((i) => phase((ph + i) % 2) * hero.step / 2 * hero.gait);
      for (const d of hero.parts) { d.p.x = hero.x + (d.dx + (d.leg !== undefined ? legX[d.leg] : 0)) * hero.flip; d.p.z = hero.z + d.dz; d.p.y = hero.y + d.dy; d.p.flip = hero.flip; }
      for (const p of pieces) {
        if (p.rider) { p.spring.p = p.rider.spring.p; continue; }          // a doll part rises with the body's card
        if (p.pending) { p.wait -= dt; if (p.wait <= 0) { p.pending = false; const up = p.up ?? open; p.spring.set(up ? 1 : 0); sound.flap({ size: Math.min(1, p.box.h / 12), up, key: p.id }); } }   // a number per piece: the engine groups by key
        p.spring.step(dt);
      }
    }
    addEventListener('resize', () => { resize(); groundLayer = null; });   // the same world, rescaled to the new size
    cv.addEventListener('pointerdown', () => sound.unlock());
    addEventListener('keydown', () => sound.unlock());     // a player on the keys alone hears it too
    // pointerup toggle disabled: clicking to interact must not collapse the world
    if (open) setOpen(true);
    let last = performance.now(), auto = true, frames = 0;
    function loop(now) { if (!auto) return; update(Math.min(0.05, Math.max(0, (now - last) / 1000))); last = now; render(); frames++; requestAnimationFrame(loop); } // dt in [0, 50 ms]
    requestAnimationFrame(loop);
    function restart() { t = 0; for (const p of pieces) { p.spring.reset(0); p.pending = false; } [hero.x, hero.z] = HERO0; hero.y = 0; hero.face = hero.flip = 1; hero.walked = hero.gait = 0; CAM.x = 0; CAM.z = 0; CAM.zoom = 1; groundLayer = null; setOpen(true); }
    window.__papercraft = { step(sec, fps = 60) { auto = false; for (let i = 0; i < Math.round(sec * fps); i++) update(1 / fps); render(); return t; }, restart,
      resume() { last = performance.now(); auto = true; requestAnimationFrame(loop); }, toggle: () => setOpen(!open), setOpen, rise, pieces: pieces.length, list: pieces, walk, hero,
      // scripted checks: place() puts the hero on whatever surface is at (x, z); walkPath() walks him there through the
      // walk field (blockers and the step limit apply) and leaves him turned that way; key events stepped through
      // step() test the live controls deterministically
      place(x, z) { const sf = walk.surface(x, z); if (!sf) return null; hero.x = x; hero.z = z; hero.y = sf.y; return sf.y; },
      walkPath(points, o) { const r = walk.route(hero, points, o); if (points.length) hero.face = Math.sign(points[points.length - 1][0] - r.trace[0][0]) || hero.face; hero.flip = hero.face; return { reached: r.reached, of: r.of, stuck: r.stuck || null, blockedBy: r.blockedBy || null, y: +hero.y.toFixed(2), on: r.on ? 'deck' : 'page' }; },
      look(x, z, zoom = 1.8) {   // a close review frame (same world); the ground layer is rebuilt only when the camera really moves
        if (Math.abs(CAM.x - x) < 1e-4 && Math.abs(CAM.z - z) < 1e-4 && Math.abs(CAM.zoom - zoom) < 1e-4) return;
        CAM.x = x; CAM.z = z; CAM.zoom = zoom; groundLayer = null;
      },
      steer(x, z) { steering = x == null || (!x && !z) ? null : [x / Math.hypot(x, z), z / Math.hypot(x, z)]; },   // walk him that way (null stops)
      get heroPos() { return { x: hero.x, y: hero.y, z: hero.z }; },
      /** measured frames per second of the live loop over ms (resume() first; headless machines without a GPU read low) */
      fps(ms = 2000) { const f0 = frames, t0 = performance.now(); return new Promise((res) => setTimeout(() => res(+((frames - f0) / ((performance.now() - t0) / 1000)).toFixed(1)), ms)); },
      buildMs: Math.round(performance.now() - T0), frame, ready: true }; // ready: the build is synchronous: wait for __papercraft?.ready
  }
  return H;
}
