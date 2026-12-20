// Santa's reindeer caught napping on the job — a wordless Christmas Eve gag,
// drawn entirely in code: a tiny software rasterizer (2x supersampled)
// paints the scene and writes a 1024x1024 PNG. No external dependencies.
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const W = 1024, H = 1024, SS = 2;
const PW = W * SS, PH = H * SS;
const buf = new Float32Array(PW * PH * 3);

// deterministic rng so two runs are byte-identical
let seed = 20261224;
function rnd() { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }

function hex(c) {
  return [parseInt(c.slice(1, 3), 16) / 255, parseInt(c.slice(3, 5), 16) / 255, parseInt(c.slice(5, 7), 16) / 255];
}
function mix(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }
function shade(c, t) { return t >= 0 ? mix(c, [1, 1, 1], t) : mix(c, [0, 0, 0], -t); }

function px(x, y, col, alpha) {
  if (x < 0 || y < 0 || x >= PW || y >= PH) return;
  const i = (y * PW + x) * 3, a = alpha === undefined ? 1 : alpha;
  buf[i] += (col[0] - buf[i]) * a;
  buf[i + 1] += (col[1] - buf[i + 1]) * a;
  buf[i + 2] += (col[2] - buf[i + 2]) * a;
}

// shape helpers work in final-image coordinates, scaled by SS internally
function bbox(x0, y0, x1, y1, fn) {
  const ax = Math.max(0, Math.floor(x0 * SS)), bx = Math.min(PW - 1, Math.ceil(x1 * SS));
  const ay = Math.max(0, Math.floor(y0 * SS)), by = Math.min(PH - 1, Math.ceil(y1 * SS));
  for (let y = ay; y <= by; y++) for (let x = ax; x <= bx; x++) fn(x / SS, y / SS, x, y);
}
function ellipse(cx, cy, rx, ry, rot, col, alpha) {
  const c = Math.cos(rot), s = Math.sin(rot), r = Math.max(rx, ry) + 2;
  bbox(cx - r, cy - r, cx + r, cy + r, (x, y, ix, iy) => {
    const dx = x - cx, dy = y - cy;
    const u = (dx * c + dy * s) / rx, v = (-dx * s + dy * c) / ry;
    if (u * u + v * v <= 1) px(ix, iy, col, alpha);
  });
}
function circle(cx, cy, r, col, alpha) { ellipse(cx, cy, r, r, 0, col, alpha); }
function capsule(x1, y1, x2, y2, w, col, alpha) {
  const r = w / 2 + 2, dx = x2 - x1, dy = y2 - y1, len2 = dx * dx + dy * dy;
  bbox(Math.min(x1, x2) - r, Math.min(y1, y2) - r, Math.max(x1, x2) + r, Math.max(y1, y2) + r, (x, y, ix, iy) => {
    let t = len2 ? ((x - x1) * dx + (y - y1) * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    const ex = x - (x1 + dx * t), ey = y - (y1 + dy * t);
    if (ex * ex + ey * ey <= (w / 2) * (w / 2)) px(ix, iy, col, alpha);
  });
}
function poly(pts, col, alpha) {
  let y0 = 1e9, y1 = -1e9;
  for (const p of pts) { y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
  for (let iy = Math.max(0, Math.floor(y0 * SS)); iy <= Math.min(PH - 1, Math.ceil(y1 * SS)); iy++) {
    const y = iy / SS, xs = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      if ((a[1] <= y && b[1] > y) || (b[1] <= y && a[1] > y))
        xs.push(a[0] + (y - a[1]) / (b[1] - a[1]) * (b[0] - a[0]));
    }
    xs.sort((p, q) => p - q);
    for (let i = 0; i + 1 < xs.length; i += 2)
      for (let ix = Math.max(0, Math.floor(xs[i] * SS)); ix <= Math.min(PW - 1, Math.ceil(xs[i + 1] * SS)); ix++)
        px(ix, iy, col, alpha);
  }
}
function bezier(p0, p1, p2, p3, w, col, alpha) {
  let prev = p0;
  for (let i = 1; i <= 180; i++) {
    const t = i / 180, u = 1 - t;
    const p = [
      u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
      u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1]];
    capsule(prev[0], prev[1], p[0], p[1], w, col, alpha);
    prev = p;
  }
}
function arc(cx, cy, r, a0, a1, w, col, alpha) {
  let prev = [cx + r * Math.cos(a0), cy + r * Math.sin(a0)];
  const n = 40;
  for (let i = 1; i <= n; i++) {
    const a = a0 + (a1 - a0) * i / n;
    const p = [cx + r * Math.cos(a), cy + r * Math.sin(a)];
    capsule(prev[0], prev[1], p[0], p[1], w, col, alpha);
    prev = p;
  }
}
function glow(cx, cy, r, col, strength) {
  bbox(cx - r, cy - r, cx + r, cy + r, (x, y, ix, iy) => {
    const d = Math.hypot(x - cx, y - cy) / r;
    if (d < 1) px(ix, iy, col, strength * (1 - d) * (1 - d));
  });
}
function star4(cx, cy, r, col, alpha) {
  poly([[cx, cy - r], [cx + r * 0.18, cy - r * 0.18], [cx + r, cy], [cx + r * 0.18, cy + r * 0.18],
        [cx, cy + r], [cx - r * 0.18, cy + r * 0.18], [cx - r, cy], [cx - r * 0.18, cy - r * 0.18]], col, alpha);
}

// ---------- palette ----------
const SKY_TOP = hex("#101c3f"), SKY_BOT = hex("#3a4a7d"), HORIZON = hex("#7d84b8");
const SNOW = hex("#eef2fb"), SNOW_SH = hex("#c3cdea"), SNOW_DP = hex("#9fb0d8");
const PINE = hex("#1d3a4a"), PINE2 = hex("#26505c");
const BROWN = hex("#9a6238"), BROWN_D = hex("#74451f"), CREAM = hex("#f2ddba"), MUZZLE = hex("#d9a877");
const RED = hex("#c62f36"), RED_D = hex("#96202a"), GOLD = hex("#f2b33d"), GOLD_L = hex("#ffd977");
const GREEN = hex("#2e7d4f"), TEAL = hex("#2a9d8f"), PINK = hex("#e88ca0"), INK = hex("#2b2135");
const MOON = hex("#fdf3cf");

// ---------- sky ----------
for (let y = 0; y < PH; y++) {
  const t = y / PH;
  const col = t < 0.62 ? mix(SKY_TOP, SKY_BOT, t / 0.62) : mix(SKY_BOT, HORIZON, (t - 0.62) / 0.38);
  for (let x = 0; x < PW; x++) { const i = (y * PW + x) * 3; buf[i] = col[0]; buf[i + 1] = col[1]; buf[i + 2] = col[2]; }
}
for (let i = 0; i < 170; i++) {
  const x = rnd() * W, y = rnd() * 560, r = 0.8 + rnd() * 1.9;
  circle(x, y, r, [1, 1, 1], 0.35 + rnd() * 0.6);
}
for (let i = 0; i < 14; i++) star4(rnd() * W, rnd() * 420, 5 + rnd() * 8, GOLD_L, 0.8);

// moon, top right
glow(858, 138, 190, MOON, 0.35);
circle(858, 138, 74, MOON);
circle(830, 112, 13, shade(MOON, -0.08));
circle(884, 166, 9, shade(MOON, -0.08));
circle(862, 96, 7, shade(MOON, -0.06));

// aurora ribbons, top-left
for (let i = 0; i < 3; i++) {
  bezier([-40, 120 + i * 46], [220, 40 + i * 52], [430, 190 + i * 40], [660, 70 + i * 44],
         52 - i * 10, i === 1 ? hex("#7fe0c3") : hex("#4fb8a5"), 0.10);
}
star4(150, 150, 26, GOLD_L, 0.95);
glow(150, 150, 70, GOLD_L, 0.35);

// distant pine ridge
function pine(x, base, h, col) {
  poly([[x, base - h], [x - h * 0.24, base - h * 0.42], [x - h * 0.13, base - h * 0.42],
        [x - h * 0.3, base], [x + h * 0.3, base], [x + h * 0.13, base - h * 0.42],
        [x + h * 0.24, base - h * 0.42]], col);
  poly([[x, base - h], [x - h * 0.1, base - h * 0.72], [x + h * 0.1, base - h * 0.72]], SNOW, 0.85);
}
for (let x = -30; x < 1080; x += 46 + rnd() * 40) pine(x, 640, 150 + rnd() * 130, PINE);
for (let x = 10; x < 1080; x += 70 + rnd() * 60) pine(x, 668, 110 + rnd() * 90, PINE2);

// little cabin with warm windows, far left
poly([[58, 656], [58, 584], [196, 584], [196, 656]], hex("#4a3226"));
poly([[42, 590], [127, 528], [212, 590]], hex("#5d3d2c"));
poly([[42, 590], [127, 528], [212, 590], [196, 590], [127, 544], [58, 590]], SNOW);
poly([[160, 566], [160, 522], [184, 522], [184, 580]], hex("#6b4a36"));
glow(96, 618, 44, GOLD_L, 0.5);
poly([[78, 600], [114, 600], [114, 636], [78, 636]], GOLD_L);
capsule(96, 600, 96, 636, 5, hex("#4a3226"));
capsule(78, 618, 114, 618, 5, hex("#4a3226"));
poly([[140, 596], [172, 596], [172, 656], [140, 656]], hex("#3a2718"));
circle(164, 628, 4, GOLD);
bezier([172, 512], [150, 478], [196, 452], [178, 414], 9, [1, 1, 1], 0.3); // chimney smoke
bezier([178, 414], [164, 384], [200, 362], [190, 330], 12, [1, 1, 1], 0.2);

// ---------- snow ground ----------
poly([[0, 648], [220, 622], [470, 644], [720, 618], [1024, 640], [1024, 1024], [0, 1024]], SNOW_SH);
poly([[0, 706], [260, 678], [560, 704], [820, 676], [1024, 700], [1024, 1024], [0, 1024]], SNOW);
ellipse(420, 872, 400, 110, 0, shade(SNOW, 0.02), 0.7);

// soft contact shadows
ellipse(420, 884, 330, 56, 0, SNOW_DP, 0.55);
ellipse(806, 856, 190, 40, 0, SNOW_DP, 0.5);

// ---------- sleigh (right, waiting) ----------
const SX = 772, SY = 796;
// runners
bezier([SX - 168, SY + 58], [SX - 60, SY + 76], [SX + 120, SY + 76], [SX + 196, SY + 30], 13, GOLD);
bezier([SX + 196, SY + 30], [SX + 224, SY + 8], [SX + 214, SY - 26], [SX + 188, SY - 30], 13, GOLD);
capsule(SX - 110, SY + 62, SX - 96, SY + 8, 11, GOLD);
capsule(SX + 96, SY + 62, SX + 84, SY + 8, 11, GOLD);
// body
poly([[SX - 176, SY - 66], [SX + 150, SY - 66], [SX + 176, SY - 116], [SX + 196, SY - 108],
      [SX + 128, SY + 16], [SX - 128, SY + 16], [SX - 186, SY - 40]], RED);
poly([[SX - 176, SY - 66], [SX + 150, SY - 66], [SX + 128, SY + 16], [SX - 128, SY + 16]], RED_D, 0.35);
capsule(SX - 182, SY - 64, SX + 156, SY - 64, 16, GOLD);
bezier([SX - 150, SY - 20], [SX - 60, SY + 8], [SX + 60, SY + 8], [SX + 140, SY - 24], 7, GOLD_L, 0.9);
// gifts piled in the sleigh
function gift(cx, cy, w, h, col, ribbon) {
  poly([[cx - w / 2, cy - h / 2], [cx + w / 2, cy - h / 2], [cx + w / 2, cy + h / 2], [cx - w / 2, cy + h / 2]], col);
  capsule(cx, cy - h / 2, cx, cy + h / 2, w * 0.16, ribbon);
  capsule(cx - w / 2, cy, cx + w / 2, cy, h * 0.16, ribbon);
  ellipse(cx - w * 0.16, cy - h / 2 - 6, w * 0.17, 9, -0.5, ribbon);
  ellipse(cx + w * 0.16, cy - h / 2 - 6, w * 0.17, 9, 0.5, ribbon);
}
gift(SX - 96, SY - 104, 108, 82, TEAL, GOLD_L);
gift(SX + 6, SY - 116, 118, 94, GREEN, RED);
gift(SX + 104, SY - 100, 92, 74, hex("#7b4fa6"), GOLD_L);
gift(SX - 34, SY - 178, 86, 66, hex("#e07b39"), CREAM);
gift(SX + 62, SY - 170, 70, 56, RED, GOLD_L);
// string of warm lights along the sleigh rim
const bulbCols = [GOLD_L, RED, TEAL, PINK, GOLD_L, GREEN, GOLD_L, RED];
for (let i = 0; i < 8; i++) {
  const bx = SX - 158 + i * 44, by = SY - 52 + Math.sin(i * 1.4) * 7;
  glow(bx, by, 26, bulbCols[i], 0.5);
  circle(bx, by, 7, bulbCols[i]);
  circle(bx - 2, by - 2, 2.4, [1, 1, 1], 0.9);
}

// ---------- Santa, arms crossed, boot tapping (far right) ----------
const TX = 918, TY = 856; // feet baseline
// legs + boots: left planted, right toe raised mid-tap
capsule(TX - 26, TY - 108, TX - 30, TY - 26, 34, RED_D);
capsule(TX + 30, TY - 108, TX + 52, TY - 40, 34, RED_D);
poly([[TX - 52, TY - 30], [TX - 8, TY - 30], [TX - 8, TY], [TX - 66, TY], [TX - 66, TY - 14]], INK); // planted boot
ellipse(TX - 30, TY - 34, 26, 12, 0, [1, 1, 1]); // cuff
poly([[TX + 34, TY - 58], [TX + 74, TY - 44], [TX + 88, TY - 16], [TX + 44, TY - 22]], INK); // tapping boot, toe down
ellipse(TX + 50, TY - 52, 24, 11, 0.5, [1, 1, 1]);
// tap motion arcs by the raised boot
arc(TX + 92, TY - 8, 26, -0.4, 1.1, 6, GOLD_L, 0.95);
arc(TX + 92, TY - 8, 44, -0.3, 1.0, 6, GOLD_L, 0.6);
// coat belly
ellipse(TX, TY - 196, 74, 104, 0, RED);
ellipse(TX, TY - 128, 76, 34, 0, [1, 1, 1]); // hem fur
capsule(TX - 66, TY - 168, TX + 66, TY - 168, 26, INK); // belt
poly([[TX - 20, TY - 184], [TX + 20, TY - 184], [TX + 20, TY - 152], [TX - 20, TY - 152]], GOLD);
poly([[TX - 11, TY - 176], [TX + 11, TY - 176], [TX + 11, TY - 160], [TX - 11, TY - 160]], INK);
capsule(TX, TY - 292, TX, TY - 196, 20, [1, 1, 1]); // coat trim
// crossed arms
capsule(TX - 64, TY - 296, TX + 48, TY - 220, 46, RED_D);
capsule(TX + 64, TY - 296, TX - 48, TY - 220, 46, shade(RED, 0.08));
capsule(TX - 64, TY - 296, TX + 48, TY - 220, 34, RED);
circle(TX + 50, TY - 218, 17, [1, 1, 1]); // cuffs
circle(TX - 50, TY - 218, 17, [1, 1, 1]);
circle(TX + 60, TY - 208, 13, hex("#f0b98a")); // hands tucked at elbows
circle(TX - 60, TY - 208, 13, hex("#f0b98a"));
// head, beard, hat
circle(TX, TY - 330, 46, hex("#f0b98a"));
ellipse(TX, TY - 288, 46, 50, 0, [1, 1, 1]); // beard
ellipse(TX, TY - 322, 40, 26, 0, hex("#f0b98a")); // face over beard
ellipse(TX - 20, TY - 316, 15, 8, 0, PINK, 0.65); // cheeks
ellipse(TX + 20, TY - 316, 15, 8, 0, PINK, 0.65);
circle(TX, TY - 312, 9, hex("#e08a5a")); // nose
capsule(TX - 26, TY - 336, TX - 8, TY - 330, 7, INK); // unimpressed brows, slanted
capsule(TX + 26, TY - 336, TX + 8, TY - 330, 7, INK);
circle(TX - 16, TY - 326, 4.5, INK);
circle(TX + 16, TY - 326, 4.5, INK);
ellipse(TX, TY - 300, 26, 11, 0, [1, 1, 1]); // moustache
poly([[TX - 48, TY - 356], [TX + 48, TY - 356], [TX + 66, TY - 428], [TX + 20, TY - 446], [TX - 30, TY - 402]], RED);
ellipse(TX, TY - 356, 52, 15, 0, [1, 1, 1]);
circle(TX + 68, TY - 424, 17, [1, 1, 1]); // pompom

// footprints in the snow leading from sleigh toward the reindeer
for (let i = 0; i < 5; i++) {
  const fx = 872 - i * 52, fy = 884 + (i % 2) * 20;
  ellipse(fx, fy, 17, 8, -0.25, SNOW_DP, 0.75);
}

// ---------- the reindeer, sprawled asleep (hero, center-left) ----------
// tail
ellipse(158, 736, 32, 21, -0.7, CREAM);
// far legs (darker), splayed
capsule(250, 800, 168, 862, 40, BROWN_D);
ellipse(158, 872, 30, 17, 0.35, INK); // hoof
capsule(520, 806, 606, 858, 40, BROWN_D);
ellipse(618, 866, 30, 17, -0.3, INK);
// body: big rounded barrel lying on its side
ellipse(392, 744, 238, 128, -0.06, BROWN);
ellipse(392, 700, 222, 104, -0.06, shade(BROWN, 0.07));
ellipse(404, 796, 196, 82, -0.04, CREAM); // belly
// spots on the flank
for (const [sx, sy, sr] of [[300, 690, 17], [356, 656, 13], [452, 668, 15], [258, 726, 12], [508, 706, 12]])
  ellipse(sx, sy, sr, sr * 0.72, -0.2, CREAM, 0.85);
// near legs flopped out
capsule(286, 826, 216, 894, 46, BROWN);
ellipse(204, 902, 34, 19, 0.3, INK);
capsule(512, 832, 574, 896, 46, BROWN);
ellipse(586, 902, 34, 19, -0.25, INK);
// one hind leg kicked up in a dream
capsule(214, 730, 128, 648, 44, BROWN);
ellipse(118, 636, 32, 18, 0.8, INK);

// gift box used as a pillow under the head
gift(648, 836, 128, 84, GREEN, GOLD_L);

// neck + head resting on the pillow, muzzle toward viewer-right
capsule(560, 716, 640, 776, 96, BROWN);
ellipse(668, 772, 96, 74, 0.32, BROWN); // head
ellipse(668, 750, 88, 60, 0.32, shade(BROWN, 0.06));
ellipse(736, 806, 58, 42, 0.32, MUZZLE); // muzzle
// glowing red nose
glow(782, 824, 58, RED, 0.55);
circle(782, 824, 21, RED);
circle(774, 816, 7, [1, 1, 1], 0.85);
// mouth: slack, tongue lolling out
arc(742, 830, 26, 0.15, 1.5, 7, BROWN_D);
ellipse(752, 856, 17, 30, 0.25, PINK); // tongue
ellipse(752, 872, 13, 12, 0.25, shade(PINK, -0.12));
// drool icicle from the tongue tip
poly([[744, 880], [760, 880], [752, 922]], hex("#bfe3f2"), 0.95);
poly([[748, 884], [756, 884], [752, 910]], [1, 1, 1], 0.8);
// closed eye: a happy sleeping curve + lashes
arc(676, 756, 24, 0.25, Math.PI - 0.25, 8, INK);
capsule(654, 764, 644, 776, 6, INK);
capsule(676, 772, 672, 786, 6, INK);
capsule(698, 764, 706, 776, 6, INK);
ellipse(640, 796, 24, 13, 0.2, PINK, 0.55); // cheek blush
// flopped ear
ellipse(596, 716, 44, 20, 0.85, BROWN_D);
ellipse(598, 720, 30, 12, 0.85, PINK, 0.8);
// antlers: one up, one squashed into the snow
function antler(x, y, dir, squashed) {
  const col = hex("#c8a06a");
  const tip = squashed ? [x + dir * 118, y + 26] : [x + dir * 66, y - 138];
  bezier([x, y], [x + dir * 26, y - (squashed ? 6 : 62)], [tip[0] - dir * 26, tip[1] + (squashed ? 4 : 40)], tip, 17, col);
  const tines = squashed ? [[0.35, 34, -52], [0.62, 30, -40], [0.85, 24, -30]]
                         : [[0.3, 44, -30], [0.55, 40, -38], [0.8, 30, -34]];
  for (const [t, dx, dy] of tines) {
    const bx = x + (tip[0] - x) * t, by = y + (tip[1] - y) * t;
    capsule(bx, by, bx + dir * dx * 0.6, by + dy, 12, col);
  }
}
antler(622, 706, -1, false); // far antler up
antler(700, 700, 1, true);   // near antler flattened sideways
// Santa hat fallen off in the snow beside the head
poly([[452, 950], [536, 934], [566, 886], [510, 878], [476, 916]], RED);
ellipse(494, 946, 48, 15, -0.16, [1, 1, 1]);
circle(570, 884, 16, [1, 1, 1]);

// ---------- harness: half on ----------
// chest strap, buckled, with bells
bezier([548, 648], [586, 720], [584, 806], [540, 868], 30, RED);
bezier([548, 648], [586, 720], [584, 806], [540, 868], 30, RED_D, 0.25);
for (let i = 0; i < 4; i++) {
  const t = i / 3, bx = 566 - Math.sin(t * 2.4) * 8, by = 690 + t * 140;
  glow(bx, by, 24, GOLD_L, 0.45);
  circle(bx, by, 13, GOLD);
  capsule(bx - 8, by + 5, bx + 8, by + 5, 4, BROWN_D);
}
// belly strap dangling loose, buckle open on the snow
bezier([420, 636], [452, 712], [440, 800], [470, 866], 26, RED);
bezier([470, 866], [520, 902], [590, 900], [648, 884], 22, RED); // strap tail in snow
poly([[640, 856], [690, 868], [680, 912], [630, 900]], GOLD); // open buckle frame, askew
poly([[652, 870], [676, 876], [670, 898], [646, 892]], SNOW);
capsule(650, 872, 672, 894, 6, GOLD);
// slack reins snaking from collar to the sleigh
bezier([588, 700], [700, 760], [640, 884], [756, 872], 11, RED_D);
bezier([756, 872], [820, 862], [838, 800], [812, 748], 11, RED_D);

// ---------- alarm clock, knocked over and ignored ----------
const AX = 846, AY = 906;
ellipse(AX, AY + 34, 52, 13, 0, SNOW_DP, 0.6);
circle(AX, AY, 46, RED);
circle(AX, AY, 37, hex("#fff7e6"));
circle(AX - 34, AY - 40, 15, GOLD); // bells
circle(AX + 34, AY - 40, 15, GOLD);
capsule(AX - 26, AY - 30, AX - 14, AY - 16, 7, INK);
capsule(AX + 26, AY - 30, AX + 14, AY - 16, 7, INK);
for (let i = 0; i < 12; i++) {
  const a = i / 12 * Math.PI * 2;
  circle(AX + Math.cos(a) * 29, AY + Math.sin(a) * 29, i % 3 === 0 ? 3.6 : 2, INK);
}
capsule(AX, AY, AX + 4, AY - 24, 6, INK); // hands: nearly midnight
capsule(AX, AY, AX - 17, AY - 12, 7, INK);
circle(AX, AY, 5, RED);
capsule(AX - 24, AY + 38, AX - 34, AY + 52, 7, INK); // feet
capsule(AX + 24, AY + 38, AX + 34, AY + 52, 7, INK);
// ringing motion arcs — ringing, and nobody cares
arc(AX - 58, AY - 34, 22, 2.4, 4.2, 6, GOLD_L, 0.95);
arc(AX + 58, AY - 34, 22, -1.1, 0.7, 6, GOLD_L, 0.95);

// ---------- sleep bubbles rising from the muzzle ----------
const bubbles = [[798, 744, 15], [788, 662, 23], [786, 566, 32], [792, 458, 42]];
for (const [bx, by, br] of bubbles) {
  circle(bx, by, br, hex("#dfe9ff"), 0.4);
  arc(bx, by, br, Math.PI * 0.9, Math.PI * 1.7, 5, [1, 1, 1], 0.85);
  star4(bx + br * 0.32, by - br * 0.3, br * 0.34, GOLD_L, 0.9);
}

// falling snow
for (let i = 0; i < 240; i++) {
  const x = rnd() * W, y = rnd() * H, r = 1.6 + rnd() * 3.6;
  circle(x, y, r, [1, 1, 1], 0.35 + rnd() * 0.55);
}
// sparkle on the snow
for (let i = 0; i < 26; i++) star4(rnd() * W, 700 + rnd() * 300, 4 + rnd() * 6, [1, 1, 1], 0.75);

// ---------- downsample + PNG encode ----------
const out = new Uint8Array(W * H * 3);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  for (let c = 0; c < 3; c++) {
    let s = 0;
    for (let dy = 0; dy < SS; dy++) for (let dx = 0; dx < SS; dx++)
      s += buf[((y * SS + dy) * PW + x * SS + dx) * 3 + c];
    out[(y * W + x) * 3 + c] = Math.max(0, Math.min(255, Math.round(s / (SS * SS) * 255)));
  }
}
const crcTable = [];
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c >>> 0;
}
function crc32(data) {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = crcTable[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4);
ihdr[8] = 8; ihdr[9] = 2; // 8-bit RGB
const raw = Buffer.alloc(H * (1 + W * 3));
for (let y = 0; y < H; y++) {
  raw[y * (1 + W * 3)] = 0;
  raw.set(out.subarray(y * W * 3, (y + 1) * W * 3), y * (1 + W * 3) + 1);
}
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk("IHDR", ihdr),
  chunk("IDAT", deflateSync(raw, { level: 9 })),
  chunk("IEND", Buffer.alloc(0)),
]);
const dir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, "entry.png"), png);
console.log("wrote", join(dir, "entry.png"), png.length, "bytes", W + "x" + H);
