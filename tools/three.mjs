// A small low-poly renderer: flat-shaded triangles, drawn back to front, as SVG polygons.
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const norm = a => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export const rotY = (p, a) => [p[0] * Math.cos(a) + p[2] * Math.sin(a), p[1], -p[0] * Math.sin(a) + p[2] * Math.cos(a)];
export const rotX = (p, a) => [p[0], p[1] * Math.cos(a) - p[2] * Math.sin(a), p[1] * Math.sin(a) + p[2] * Math.cos(a)];
export const rotZ = (p, a) => [p[0] * Math.cos(a) - p[1] * Math.sin(a), p[0] * Math.sin(a) + p[1] * Math.cos(a), p[2]];
export const mix = (a, b, t) => a.map((v, k) => v + (b[k] - v) * t);
export const hex = h => [1, 3, 5].map(k => parseInt(h.slice(k, k + 2), 16));
export const hash = n => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
const r1 = n => Math.round(n * 10) / 10;

export function camera(eye, target, fov, H, cx, cy) {
  const f = norm(sub(target, eye)), r = norm(cross(f, [0, 1, 0])), u = cross(r, f);
  const F = (H / 2) / Math.tan(fov * Math.PI / 360);
  return { eye, project(p) { const v = sub(p, eye), z = dot(v, f); return [cx + F * dot(v, r) / z, cy - F * dot(v, u) / z, z]; } };
}

/**
 * tris: { p:[a,b,c,…] (any flat polygon), c:[r,g,b], o?: centre the normal points away from, e?: emissive, two?: no culling }
 * Returns SVG polygons, farthest first.
 */
export function render(tris, cam, { light = [-.55, .65, .55], amb = .38, dif = .72, spec = 0, shin = 24, fog = null, edge = .7 } = {}) {
  const L = norm(light), out = [];
  for (const t of tris) {
    // Newell's normal, so a polygon of any size works.
    let n = [0, 0, 0];
    t.p.forEach((p, k) => { const q = t.p[(k + 1) % t.p.length]; n = add(n, [(p[1] - q[1]) * (p[2] + q[2]), (p[2] - q[2]) * (p[0] + q[0]), (p[0] - q[0]) * (p[1] + q[1])]); });
    if (Math.hypot(...n) < 1e-9) continue;
    n = norm(n);
    const ctr = mul(t.p.reduce(add, [0, 0, 0]), 1 / t.p.length);
    if (t.o && dot(n, sub(ctr, t.o)) < 0) n = mul(n, -1);
    const toEye = norm(sub(cam.eye, ctr));
    if (!t.two && dot(n, toEye) <= 0) continue;
    if (t.two && dot(n, toEye) < 0) n = mul(n, -1);
    let col = t.c;
    if (!t.e) {
      const d = Math.max(0, dot(n, L));
      const sp = t.spec ?? spec;
      const s = sp ? sp * Math.pow(Math.max(0, dot(n, norm(add(L, toEye)))), t.shin ?? shin) * 255 : 0;
      col = col.map(v => v * (amb + dif * d) + s);
    }
    const P = t.p.map(p => cam.project(p));
    const z = P.reduce((m, q) => m + q[2], 0) / P.length;
    if (fog) col = mix(col, fog.c, Math.min(1, Math.max(0, (z - fog.near) / (fog.far - fog.near))) * fog.amt);
    const rgb = `rgb(${col.map(v => Math.max(0, Math.min(255, Math.round(v)))).join(",")})`;
    out.push([z, `<polygon points="${P.map(q => `${r1(q[0])},${r1(q[1])}`).join(" ")}" fill="${rgb}" stroke="${rgb}" stroke-width="${edge}" stroke-linejoin="round"${t.op != null ? ` opacity="${t.op}"` : ""}/>`]);
  }
  out.sort((x, y) => y[0] - x[0]);
  return out.map(x => x[1]).join("");
}

/** A prism between two closed outlines (same point count): side walls and caps. */
export function prism(bottom, top, c, o, caps = true) {
  const tris = [], n = bottom.length;
  for (let k = 0; k < n; k++) {
    const k2 = (k + 1) % n;
    tris.push({ p: [bottom[k], bottom[k2], top[k2]], c, o }, { p: [bottom[k], top[k2], top[k]], c, o });
  }
  if (caps) for (let k = 1; k < n - 1; k++) {
    tris.push({ p: [top[0], top[k], top[k + 1]], c, o }, { p: [bottom[0], bottom[k], bottom[k + 1]], c, o });
  }
  return tris;
}
