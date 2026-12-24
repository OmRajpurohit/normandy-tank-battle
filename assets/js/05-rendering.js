/* ===== FILE: assets/js/05-rendering.js ===== */
/* ---------- battlefield rendering (COD-style chase POV, stylized realism) ---------- */
const canvas = $("gameCanvas");
const ctx = canvas.getContext("2d");
function resizeCanvas() {
  const w = window.innerWidth, h = window.innerHeight;
  const dpr = qualityDpr();
  G.size.w = Math.max(280, w); G.size.h = Math.max(280, h);
  canvas.width = Math.round(G.size.w * dpr);
  canvas.height = Math.round(G.size.h * dpr);
}
window.addEventListener("resize", resizeCanvas);
/* ================================================================
   Real-time 3D battlefield renderer (custom WebGL, no dependencies)
   - Procedural canvas textures, merged static map geometry per
     material, one dynamic buffer set for tanks/particles.
   - Directional sun + shadow map (quality-gated), hemisphere
     ambient, fog, warm colour grade + vignette in the shader.
   - Falls back to the 2D renderer above if WebGL is unavailable.
   World: x east, y south (game), height up. GL: X=x, Y=height, Z=y.
   ================================================================ */
const GL3D = (() => {
  const glCanvas = $("glCanvas");
  let gl = null, ok = false, failed = false;
  const M = {};            /* materials */
  let prog = null, depthProg = null, uni = {}, dUni = {};
  let postProg = null, postUni = {}, postBuf = null;
  let postFBO = null, postTex = null, postDepth = null, postW = 0, postH = 0, postOk = false;
  let staticMeshes = [], staticKey = "";
  let dynBuffers = {}, shadowFBO = null, shadowTex = null, shadowSize = 0;
  let camPos = [0, 160, 0], camTarget = [0, 0, 0], viewProj = null, camRight = [1, 0, 0], camUp = [0, 1, 0];
  let frameNo = 0, lastNow = 0;
  const SUN_DIR = (() => { const v = [-0.55, 0.78, -0.34], l = Math.hypot(...v); return v.map((x) => x / l); })();

  /* ---------- small math ---------- */
  const m4ident = () => [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1];
  function m4mul(a, b) { const o = new Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
      o[c*4+r] = a[r]*b[c*4] + a[4+r]*b[c*4+1] + a[8+r]*b[c*4+2] + a[12+r]*b[c*4+3]; }
    return o; }
  function m4persp(fov, asp, near, far) { const f = 1 / Math.tan(fov/2), o = new Array(16).fill(0);
    o[0]=f/asp; o[5]=f; o[10]=(far+near)/(near-far); o[11]=-1; o[14]=2*far*near/(near-far); return o; }
  function m4ortho(l, r, b, t, n, f) { const o = m4ident();
    o[0]=2/(r-l); o[5]=2/(t-b); o[10]=-2/(f-n); o[12]=-(r+l)/(r-l); o[13]=-(t+b)/(t-b); o[14]=-(f+n)/(f-n); return o; }
  const vsub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
  const vcross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
  const vnorm=(a)=>{const l=Math.hypot(a[0],a[1],a[2])||1;return[a[0]/l,a[1]/l,a[2]/l];};
  function m4look(eye, target, up) {
    const z = vnorm(vsub(eye, target)), x = vnorm(vcross(up, z)), y = vcross(z, x);
    return [x[0],y[0],z[0],0, x[1],y[1],z[1],0, x[2],y[2],z[2],0,
      -(x[0]*eye[0]+x[1]*eye[1]+x[2]*eye[2]), -(y[0]*eye[0]+y[1]*eye[1]+y[2]*eye[2]),
      -(z[0]*eye[0]+z[1]*eye[1]+z[2]*eye[2]), 1];
  }
  const hexRgb = (hex) => { const n = parseInt(String(hex).replace("#",""), 16);
    return [((n>>16)&255)/255, ((n>>8)&255)/255, (n&255)/255]; };
  const colCache = {};
  function parseColor(c) {
    if (Array.isArray(c)) return c;
    if (colCache[c]) return colCache[c];
    let out = [1,1,1,1];
    if (typeof c === "string") {
      if (c[0] === "#") { const rgb = hexRgb(c.length === 4 ? "#"+c[1]+c[1]+c[2]+c[2]+c[3]+c[3] : c); out = [rgb[0],rgb[1],rgb[2],1]; }
      else { const m = c.match(/[\d.]+/g); if (m) out = [+m[0]/255, +m[1]/255, +m[2]/255, m[3] == null ? 1 : +m[3]]; }
    }
    colCache[c] = out; return out;
  }
  const tint = (hex, f, a) => { const c = hexRgb(hex); return [Math.min(1,c[0]*f), Math.min(1,c[1]*f), Math.min(1,c[2]*f), a == null ? 1 : a]; };
  let seed = 1234567;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const hash = (x, y) => { let h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return h - Math.floor(h); };

  /* ---------- procedural textures (512px, fbm bases, painted detail,
     luminance-derived normal maps for real surface relief) ---------- */
  function uploadTex(c, mips) {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    if (mips) gl.generateMipmap(gl.TEXTURE_2D);
    const aniso = gl.getExtension("EXT_texture_filter_anisotropic");
    if (aniso) gl.texParameteri(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT,
      Math.min(8, gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
    return t;
  }
  let flatNormTex = null;
  function flatNorm() {
    if (flatNormTex) return flatNormTex;
    const c = document.createElement("canvas"); c.width = c.height = 4;
    const g = c.getContext("2d"); g.fillStyle = "rgb(128,128,255)"; g.fillRect(0, 0, 4, 4);
    flatNormTex = uploadTex(c, false);
    return flatNormTex;
  }
  function normalFromCanvas(c, strength) {
    if (c.width > 256) {
      const small = document.createElement("canvas");
      small.width = small.height = 256;
      small.getContext("2d").drawImage(c, 0, 0, 256, 256);
      c = small;
    }
    const S = c.width, src = c.getContext("2d").getImageData(0, 0, S, S).data;
    const h = new Float32Array(S * S);
    for (let i = 0; i < S * S; i++)
      h[i] = (src[i*4] * 0.299 + src[i*4+1] * 0.587 + src[i*4+2] * 0.114) / 255;
    const out = document.createElement("canvas"); out.width = out.height = S;
    const og = out.getContext("2d"), img = og.createImageData(S, S), d = img.data;
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const xm = (x - 1 + S) % S, xp = (x + 1) % S, ym = (y - 1 + S) % S, yp = (y + 1) % S;
      const dx = (h[y*S+xp] - h[y*S+xm]) * strength;
      const dy = (h[yp*S+x] - h[ym*S+x]) * strength;
      const il = 1 / Math.hypot(dx, dy, 1), i = (y * S + x) * 4;
      d[i] = (-dx * il * 0.5 + 0.5) * 255;
      d[i+1] = (dy * il * 0.5 + 0.5) * 255;
      d[i+2] = (il * 0.5 + 0.5) * 255;
      d[i+3] = 255;
    }
    og.putImageData(img, 0, 0);
    return uploadTex(out, true);
  }
  function makeTex(size, draw, opts) {
    opts = opts || {};
    const S = Math.max(64, Math.round(size * (settings.quality === "low" ? 0.5 : 1)));
    const c = document.createElement("canvas"); c.width = c.height = S;
    draw(c.getContext("2d"), S);
    return { map: uploadTex(c, true),
             norm: opts.bump === 0 ? flatNorm() : normalFromCanvas(c, opts.bump || 2.4) };
  }
  /* tileable value-noise fbm base, palette-mapped per pixel */
  function noiseFill(g, S, stops, freq, oct, grain) {
    const lats = [];
    for (let o = 0; o < oct; o++) {
      const f = freq << o, a = new Float32Array(f * f);
      for (let i = 0; i < a.length; i++) a[i] = rnd();
      lats.push([f, a]);
    }
    const img = g.createImageData(S, S), d = img.data;
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      let v = 0, amp = 0.55, tot = 0;
      for (let o = 0; o < oct; o++) {
        const f = lats[o][0], a = lats[o][1];
        const gx = x / S * f, gy = y / S * f;
        const ix = Math.floor(gx), iy = Math.floor(gy);
        let fx = gx - ix, fy = gy - iy;
        fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
        const i0 = ix % f, i1 = (ix + 1) % f, j0 = (iy % f) * f, j1 = ((iy + 1) % f) * f;
        v += amp * ((a[j0+i0] * (1-fx) + a[j0+i1] * fx) * (1-fy) +
                    (a[j1+i0] * (1-fx) + a[j1+i1] * fx) * fy);
        tot += amp; amp *= 0.52;
      }
      v /= tot;
      let lo = stops[0], hi = stops[stops.length - 1];
      for (let k = 0; k < stops.length - 1; k++)
        if (v >= stops[k][0] && v <= stops[k+1][0]) { lo = stops[k]; hi = stops[k+1]; break; }
      const t = clamp((v - lo[0]) / Math.max(0.0001, hi[0] - lo[0]), 0, 1);
      const gr = grain ? (rnd() - 0.5) * grain : 0, i = (y * S + x) * 4;
      d[i]   = lo[1][0] + (hi[1][0] - lo[1][0]) * t + gr;
      d[i+1] = lo[1][1] + (hi[1][1] - lo[1][1]) * t + gr;
      d[i+2] = lo[1][2] + (hi[1][2] - lo[1][2]) * t + gr;
      d[i+3] = 255;
    }
    g.putImageData(img, 0, 0);
  }
  function speckle(g, S, n, colors, rMin, rMax, alpha) {
    for (let i = 0; i < n; i++) {
      g.globalAlpha = alpha * (0.4 + rnd() * 0.6);
      g.fillStyle = colors[(rnd() * colors.length) | 0];
      const r = rMin + rnd() * (rMax - rMin);
      g.beginPath(); g.ellipse(rnd()*S, rnd()*S, r, r*(0.5+rnd()*0.8), rnd()*3, 0, 6.29); g.fill();
    }
    g.globalAlpha = 1;
  }
  function blotch(g, S, n, colors, alpha) {
    for (let i = 0; i < n; i++) {
      const x = rnd()*S, y = rnd()*S, r = S * (0.06 + rnd() * 0.2);
      const gr = g.createRadialGradient(x, y, 1, x, y, r);
      const col = colors[(rnd() * colors.length) | 0];
      gr.addColorStop(0, col); gr.addColorStop(1, "rgba(0,0,0,0)");
      g.globalAlpha = alpha * (0.5 + rnd() * 0.5); g.fillStyle = gr;
      g.beginPath(); g.arc(x, y, r, 0, 6.29); g.fill();
    }
    g.globalAlpha = 1;
  }
  function cracks(g, S, n, color, alpha) {
    g.strokeStyle = color; g.globalAlpha = alpha;
    for (let i = 0; i < n; i++) {
      let x = rnd()*S, y = rnd()*S, a = rnd() * 6.29;
      g.lineWidth = 0.8 + rnd() * 1.4; g.beginPath(); g.moveTo(x, y);
      const steps = 4 + (rnd() * 6 | 0);
      for (let k = 0; k < steps; k++) {
        a += (rnd() - 0.5) * 1.1;
        x += Math.cos(a) * (10 + rnd() * 26); y += Math.sin(a) * (10 + rnd() * 26);
        g.lineTo(x, y);
      }
      g.stroke();
    }
    g.globalAlpha = 1;
  }
  function streaks(g, S, n, color, alpha, lenFrac) {
    for (let i = 0; i < n; i++) {
      const x = rnd() * S, y = rnd() * S * 0.5, w = 2 + rnd() * 9, len = S * lenFrac * (0.4 + rnd());
      const gr = g.createLinearGradient(0, y, 0, y + len);
      gr.addColorStop(0, color); gr.addColorStop(1, "rgba(0,0,0,0)");
      g.globalAlpha = alpha * (0.4 + rnd() * 0.6); g.fillStyle = gr;
      g.fillRect(x, y, w, len);
    }
    g.globalAlpha = 1;
  }
  function blockWall(g, S, rows, cols, palette, mortar) {
    const bh = S / rows, bw = S / cols;
    g.fillStyle = mortar; g.fillRect(0, 0, S, S);
    for (let r = 0; r < rows; r++) {
      const off = (r % 2) * bw / 2;
      for (let cx = -1; cx < cols + 1; cx++) {
        const x = cx * bw + off, y = r * bh, m = Math.max(2, S / 170);
        g.fillStyle = palette[(rnd() * palette.length) | 0];
        g.fillRect(x + m, y + m, bw - m * 2, bh - m * 2);
        g.fillStyle = "rgba(255,246,225,0.20)"; g.fillRect(x + m, y + m, bw - m * 2, 2.5);
        g.fillStyle = "rgba(40,28,16,0.28)"; g.fillRect(x + m, y + bh - m - 3, bw - m * 2, 3);
        g.fillStyle = "rgba(255,246,225,0.10)"; g.fillRect(x + m, y + m, 2.5, bh - m * 2);
        if (rnd() < 0.3) { g.fillStyle = "rgba(60,44,26,0.16)";
          g.fillRect(x + m + rnd() * bw * 0.5, y + m, bw * 0.3, bh - m * 2); }
      }
    }
    speckle(g, S, 2600, ["rgba(50,38,22,0.5)","rgba(255,240,210,0.4)","rgba(90,70,44,0.5)"], 0.7, 2.4, 0.5);
  }
  function windowsDetailed(g, S, cols, rows, frame, glass, shutter) {
    const ww = S / cols, wh = S / rows;
    for (let cx = 0; cx < cols; cx++) for (let ry = 0; ry < rows; ry++) {
      const x = cx*ww + ww*0.32, y = ry*wh + wh*0.2, w = ww*0.36, h = wh*0.54;
      const broken = rnd() < 0.14;
      g.fillStyle = "rgba(30,22,14,0.4)"; g.fillRect(x - 5, y - 3, w + 12, h + 12); /* reveal shadow */
      if (shutter) for (const sd of [-1, 1]) {
        g.fillStyle = shutter; g.fillRect(x + (sd < 0 ? -w*0.34 - 3 : w + 3), y, w*0.34, h);
        g.fillStyle = "rgba(0,0,0,0.3)";
        for (let sl = 2; sl < h - 2; sl += 5) g.fillRect(x + (sd < 0 ? -w*0.34 - 3 : w + 3), y + sl, w*0.34, 1.6);
      }
      g.fillStyle = frame; g.fillRect(x - 3, y - 3, w + 6, h + 6);
      const gr = g.createLinearGradient(x, y, x + w, y + h);
      if (broken) { gr.addColorStop(0, "#14161a"); gr.addColorStop(1, "#050607"); }
      else { gr.addColorStop(0, glass); gr.addColorStop(0.45, "#2c3644"); gr.addColorStop(1, "#171e28"); }
      g.fillStyle = gr; g.fillRect(x, y, w, h);
      if (!broken) {
        g.fillStyle = "rgba(210,230,245,0.4)";
        g.beginPath(); g.moveTo(x + w*0.12, y + h); g.lineTo(x + w*0.55, y);
        g.lineTo(x + w*0.8, y); g.lineTo(x + w*0.4, y + h); g.fill();
        g.fillStyle = frame; g.fillRect(x + w/2 - 1.5, y, 3, h); g.fillRect(x, y + h*0.42, w, 3);
      } else {
        g.strokeStyle = "rgba(190,200,210,0.5)"; g.lineWidth = 1.2;
        g.beginPath(); g.moveTo(x, y + h*0.3); g.lineTo(x + w*0.5, y + h*0.55); g.lineTo(x + w, y + h*0.25); g.stroke();
      }
      g.fillStyle = frame; g.fillRect(x - 6, y + h + 3, w + 12, 5); /* sill */
      g.fillStyle = "rgba(255,250,235,0.35)"; g.fillRect(x - 6, y + h + 3, w + 12, 1.6);
      streaksAt(g, x + w*0.2, y + h + 8, w*0.6, wh*0.3);
    }
  }
  function streaksAt(g, x, y, w, len) {
    const gr = g.createLinearGradient(0, y, 0, y + len);
    gr.addColorStop(0, "rgba(52,42,28,0.4)"); gr.addColorStop(1, "rgba(52,42,28,0)");
    g.fillStyle = gr; g.fillRect(x, y, w, len);
  }
  function leafTexture(palette, twig, count, leafLen) {
    return (g, S) => {
      g.clearRect(0, 0, S, S);
      /* woody twigs radiating under the leaves */
      g.strokeStyle = twig; g.lineCap = "round";
      for (let i = 0; i < 26; i++) {
        const a = rnd() * 6.29, r = S * (0.3 + rnd() * 0.2);
        g.lineWidth = 2 + rnd() * 3.4; g.globalAlpha = 0.85;
        g.beginPath(); g.moveTo(S/2, S/2);
        g.quadraticCurveTo(S/2 + Math.cos(a + 0.4) * r * 0.55, S/2 + Math.sin(a + 0.4) * r * 0.55,
          S/2 + Math.cos(a) * r, S/2 + Math.sin(a) * r);
        g.stroke();
      }
      g.globalAlpha = 1;
      for (let i = 0; i < count; i++) {
        const a = rnd() * 6.29, r = Math.sqrt(rnd()) * S * 0.47;
        const x = S/2 + Math.cos(a) * r, y = S/2 + Math.sin(a) * r;
        const len = leafLen * (0.65 + rnd() * 0.8) * (S / 512);
        const wid = len * (0.34 + rnd() * 0.14);
        const rot = a + (rnd() - 0.5) * 1.7;
        const col = palette[(rnd() * palette.length) | 0];
        g.save(); g.translate(x, y); g.rotate(rot);
        g.fillStyle = col; g.globalAlpha = 0.96;
        g.beginPath();
        g.moveTo(-len/2, 0);
        g.quadraticCurveTo(-len*0.1, -wid, len/2, 0);
        g.quadraticCurveTo(-len*0.1, wid, -len/2, 0);
        g.fill();
        g.strokeStyle = "rgba(255,255,230,0.28)"; g.lineWidth = 1;
        g.beginPath(); g.moveTo(-len/2, 0); g.lineTo(len/2, 0); g.stroke();
        g.fillStyle = "rgba(0,0,0,0.18)";
        g.beginPath(); g.moveTo(-len/2, 0);
        g.quadraticCurveTo(-len*0.1, wid, len/2, 0); g.lineTo(-len/2, 0); g.fill();
        g.restore();
      }
      g.globalAlpha = 1;
    };
  }
  function buildTextures() {
    seed = 987654;
    const T = {};
    T.white = makeTex(64, (g,S)=>{ g.fillStyle="#fff"; g.fillRect(0,0,S,S); }, { bump:0 });
    T.grass = makeTex(512,(g,S)=>{
      noiseFill(g,S,[[0,[82,84,58]],[0.45,[102,104,72]],[0.75,[122,122,86]],[1,[144,140,102]]],5,3,24);
      blotch(g,S,18,["rgba(140,116,74,0.55)","rgba(96,100,66,0.5)","rgba(164,152,104,0.5)","rgba(110,92,62,0.45)"],0.42);
      for (let i=0;i<5200;i++){ const x=rnd()*S,y=rnd()*S;
        g.strokeStyle=["#8a8c64","#6c7050","#9a9a74","#7c7e5c","#b0aa88"][(rnd()*5)|0];
        g.globalAlpha=0.5+rnd()*0.5; g.lineWidth=1.1;
        g.beginPath();g.moveTo(x,y);g.lineTo(x+(rnd()-0.5)*5,y-4-rnd()*7);g.stroke(); }
      g.globalAlpha=1;
      speckle(g,S,700,["#8a7a4e","#6e5f3c","#c2b184"],0.8,2.6,0.5); }, { bump:2.0 });
    T.sand = makeTex(512,(g,S)=>{
      noiseFill(g,S,[[0,[172,138,96]],[0.45,[198,164,116]],[0.78,[218,188,140]],[1,[232,208,164]]],4,3,26);
      /* wind ripples: paired light crest / shadow trough */
      for (let y=2;y<S;y+=17){
        for (const [dy,col,al] of [[0,"rgba(255,238,196,0.28)",1],[3.4,"rgba(150,112,66,0.24)",1]]){
          g.strokeStyle=col; g.globalAlpha=al; g.lineWidth=2.6;
          g.beginPath();
          for (let x=0;x<=S;x+=7) g.lineTo(x, y+dy+Math.sin(x*0.045+y*0.7)*3.2+Math.sin(x*0.013+y)*2);
          g.stroke();
        }
      }
      g.globalAlpha=1;
      speckle(g,S,5200,["#f6e2b2","#c39e62","#9a7a48","#e8cc96"],0.7,2.2,0.65);
      for (let i=0;i<130;i++){ const x=rnd()*S,y=rnd()*S,r=1.6+rnd()*3.4;
        g.fillStyle="rgba(90,68,42,0.55)"; g.beginPath();g.ellipse(x+1.4,y+1.8,r,r*0.7,0,0,6.29);g.fill();
        g.fillStyle=["#a88a64","#c4aa7e","#8a7352"][(rnd()*3)|0];
        g.beginPath();g.ellipse(x,y,r,r*0.7,rnd()*3,0,6.29);g.fill(); } }, { bump:2.6 });
    T.dirt = makeTex(512,(g,S)=>{
      noiseFill(g,S,[[0,[104,90,66]],[0.5,[138,122,94]],[1,[172,156,124]]],5,3,30);
      blotch(g,S,14,["rgba(84,70,50,0.5)","rgba(180,164,130,0.45)"],0.4);
      cracks(g,S,16,"rgba(62,50,36,0.6)",0.7);
      speckle(g,S,4200,["#7d6e52","#c2b294","#5f5138","#d8c8a4"],0.8,3.4,0.6); }, { bump:2.4 });
    T.road = makeTex(512,(g,S)=>{ /* u along road, v across */
      noiseFill(g,S,[[0,[116,108,94]],[0.5,[142,134,116]],[1,[168,160,142]]],5,3,26);
      blotch(g,S,18,["rgba(96,88,72,0.5)","rgba(178,170,150,0.45)","rgba(120,104,80,0.4)"],0.42);
      /* polished wheel tracks */
      for (const y0 of [S*0.17,S*0.7]){
        const gr=g.createLinearGradient(0,y0,0,y0+S*0.13);
        gr.addColorStop(0,"rgba(70,62,50,0)");gr.addColorStop(0.5,"rgba(70,62,50,0.42)");gr.addColorStop(1,"rgba(70,62,50,0)");
        g.fillStyle=gr; g.fillRect(0,y0,S,S*0.13);
      }
      /* concrete slab joints across + centre joint */
      g.fillStyle="rgba(52,48,40,0.75)";
      g.fillRect(0,0,4,S); g.fillRect(S/2-2,0,4,S);
      g.fillRect(0,S/2-2,S,4);
      g.fillStyle="rgba(255,248,228,0.28)"; g.fillRect(4,0,2,S); g.fillRect(S/2+2,0,2,S);
      /* worn edge lines */
      for (const y0 of [7,S-11]) for (let x=0;x<S;x+=26){
        if (rnd()<0.22) continue;
        g.fillStyle="rgba(238,230,208,0.55)"; g.fillRect(x,y0,24,4.4);
      }
      cracks(g,S,30,"rgba(56,50,42,0.65)",0.8);
      for (let i=0;i<7;i++){ g.fillStyle="rgba(88,80,66,0.5)";
        g.fillRect(rnd()*S,rnd()*S,40+rnd()*90,26+rnd()*60); }
      speckle(g,S,3600,["#6e6352","#c0b49c","#57503f"],0.8,3,0.55); }, { bump:2.2 });
    T.sandstone = makeTex(512,(g,S)=>{
      blockWall(g,S,7,3,["#c8a878","#bfa071","#d4b586","#b59668","#cdb088"],"#8a6f4a");
      blotch(g,S,12,["rgba(226,204,160,0.5)","rgba(140,110,72,0.45)"],0.35);
      windowsDetailed(g,S,3,2,"#7d5f3a","#4c4a42","#6e5638");
      streaks(g,S,16,"rgba(96,74,46,0.55)",0.5,0.5); }, { bump:3.2 });
    T.sandstonePlain = makeTex(512,(g,S)=>{
      blockWall(g,S,8,3,["#cdb088","#c2a67a","#d8bc94","#b99c6e"],"#8f7350");
      blotch(g,S,12,["rgba(230,208,166,0.5)","rgba(142,112,74,0.4)"],0.35);
      streaks(g,S,18,"rgba(100,78,50,0.5)",0.45,0.55); }, { bump:3.2 });
    T.brick = makeTex(512,(g,S)=>{
      blockWall(g,S,16,5,["#9c5f46","#a86c4e","#8f5540","#b27a58","#95573e"],"#c9bda6");
      blotch(g,S,10,["rgba(70,44,32,0.45)","rgba(200,170,140,0.35)"],0.35);
      windowsDetailed(g,S,3,2,"#e6dcc4","#64788c","#4c5c4a");
      streaks(g,S,12,"rgba(60,40,28,0.5)",0.45,0.5); }, { bump:3.4 });
    T.stone = makeTex(512,(g,S)=>{
      blockWall(g,S,7,3,["#aca28c","#a29a84","#b8b09a","#98907a","#b2a890"],"#6e685a");
      blotch(g,S,12,["rgba(120,124,96,0.4)","rgba(210,204,182,0.4)"],0.35);
      windowsDetailed(g,S,3,2,"#e8dfc8","#5c7082","#5c6a52");
      streaks(g,S,14,"rgba(70,72,58,0.5)",0.45,0.5); }, { bump:3.2 });
    T.concrete = makeTex(512,(g,S)=>{
      noiseFill(g,S,[[0,[132,132,128]],[0.5,[158,158,152]],[1,[184,184,176]]],4,3,24);
      g.fillStyle="rgba(88,86,78,0.65)";
      g.fillRect(0,S/2-2,S,4); g.fillRect(S/2-2,0,4,S);
      g.fillStyle="rgba(255,252,240,0.25)"; g.fillRect(0,S/2+2,S,2); g.fillRect(S/2+2,0,2,S);
      for (let i=0;i<4;i++) for (let j=0;j<4;j++){
        g.fillStyle="rgba(70,68,60,0.7)";
        g.beginPath();g.arc(S*(0.14+i*0.24),S*(0.14+j*0.24),4.4,0,6.29);g.fill();
        g.fillStyle="rgba(255,252,240,0.3)";
        g.beginPath();g.arc(S*(0.14+i*0.24)-1.4,S*(0.14+j*0.24)-1.6,2,0,6.29);g.fill();
      }
      cracks(g,S,20,"rgba(76,74,66,0.65)",0.75);
      streaks(g,S,22,"rgba(92,90,80,0.55)",0.5,0.6);
      speckle(g,S,3800,["#8d8a80","#d0cdc0","#76736a"],0.8,2.8,0.55); }, { bump:2.4 });
    T.rock = makeTex(512,(g,S)=>{
      noiseFill(g,S,[[0,[92,78,62]],[0.4,[126,108,86]],[0.72,[156,136,110]],[1,[182,162,134]]],4,4,32);
      /* sedimentary strata */
      for (let y=0;y<S;){
        const hh=16+rnd()*38;
        g.fillStyle=["rgba(120,90,60,0.34)","rgba(206,170,122,0.3)","rgba(84,62,42,0.34)","rgba(160,124,84,0.3)"][(rnd()*4)|0];
        g.beginPath(); g.moveTo(0,y);
        for (let x=0;x<=S;x+=24) g.lineTo(x,y+Math.sin(x*0.02+y)*4+(rnd()-0.5)*4);
        g.lineTo(S,y+hh); g.lineTo(0,y+hh); g.fill();
        g.fillStyle="rgba(48,36,24,0.5)"; g.fillRect(0,y+hh-2.4,S,2.4);
        g.fillStyle="rgba(255,240,210,0.22)"; g.fillRect(0,y+hh,S,2);
        y+=hh;
      }
      cracks(g,S,26,"rgba(54,40,28,0.6)",0.8);
      speckle(g,S,4600,["#6b5136","#d8ba8c","#4e3c28","#c4a276"],0.8,3.6,0.6); }, { bump:3.8 });
    T.metal = makeTex(512,(g,S)=>{
      g.fillStyle="#83806f"; g.fillRect(0,0,S,S);
      for (let x=0;x<S;x+=42){ const gr=g.createLinearGradient(x,0,x+42,0);
        gr.addColorStop(0,"rgba(28,28,24,0.5)");gr.addColorStop(0.32,"rgba(255,252,240,0.22)");
        gr.addColorStop(0.55,"rgba(255,252,240,0.05)");gr.addColorStop(1,"rgba(28,28,24,0.5)");
        g.fillStyle=gr;g.fillRect(x,0,42,S); }
      blotch(g,S,22,["rgba(150,96,60,0.55)","rgba(112,74,48,0.5)","rgba(170,120,78,0.45)"],0.45);
      streaks(g,S,30,"rgba(122,76,44,0.6)",0.55,0.7);
      for (let y=20;y<S;y+=86) for (let x=14;x<S;x+=42){
        g.fillStyle="rgba(40,40,36,0.8)"; g.beginPath();g.arc(x,y,3.4,0,6.29);g.fill();
        g.fillStyle="rgba(255,252,240,0.4)"; g.beginPath();g.arc(x-1.2,y-1.4,1.5,0,6.29);g.fill();
      }
      speckle(g,S,2400,["#5d5a4e","#b4b09e","#7a5638"],0.8,3,0.55); }, { bump:2.8 });
    T.rust = makeTex(512,(g,S)=>{
      noiseFill(g,S,[[0,[82,54,36]],[0.45,[128,84,52]],[0.78,[166,112,68]],[1,[196,142,92]]],6,3,36);
      blotch(g,S,24,["rgba(66,42,28,0.55)","rgba(204,150,96,0.5)"],0.45);
      streaks(g,S,26,"rgba(88,56,34,0.6)",0.55,0.7);
      speckle(g,S,5200,["#d09a5e","#4e3220","#b87a48","#6e4a30"],0.8,3.6,0.65); }, { bump:3.4 });
    T.roof = makeTex(512,(g,S)=>{
      g.fillStyle="#7c4433"; g.fillRect(0,0,S,S);
      const rows=9, rh=S/rows, tw=S/11;
      for (let r=rows-1;r>=0;r--){
        for (let cx=-1;cx<12;cx++){
          const x=cx*tw+(r%2)*tw/2, y=r*rh;
          const base=["#9c5540","#8f4c38","#a86046","#85452f","#96503c"][(rnd()*5)|0];
          const gr=g.createLinearGradient(x,y,x+tw,y);
          gr.addColorStop(0,"rgba(40,20,14,0.55)");gr.addColorStop(0.4,base);
          gr.addColorStop(0.62,"rgba(255,220,190,0.24)");gr.addColorStop(1,"rgba(40,20,14,0.55)");
          g.fillStyle=gr;
          g.beginPath();
          g.moveTo(x,y); g.lineTo(x+tw,y); g.lineTo(x+tw,y+rh*0.82);
          g.quadraticCurveTo(x+tw/2,y+rh*1.14,x,y+rh*0.82); g.fill();
          g.fillStyle="rgba(30,16,10,0.5)"; g.fillRect(x,y+rh*0.9,tw,3);
        }
      }
      blotch(g,S,10,["rgba(96,110,66,0.4)","rgba(60,36,26,0.4)"],0.35);
      speckle(g,S,1600,["#c08464","#5f3426"],0.8,2.6,0.5); }, { bump:3.6 });
    T.wood = makeTex(512,(g,S)=>{
      const pw=S/6;
      for (let pI=0;pI<6;pI++){
        const x=pI*pw;
        g.fillStyle=["#8a6c48","#7d6240","#957550","#846644"][(rnd()*4)|0];
        g.fillRect(x,0,pw,S);
        for (let i=0;i<26;i++){ const px=x+3+rnd()*(pw-6);
          g.strokeStyle=rnd()<0.5?"rgba(58,40,22,0.5)":"rgba(196,160,110,0.4)";
          g.lineWidth=0.9+rnd()*1.4; g.beginPath(); g.moveTo(px,0);
          g.bezierCurveTo(px+(rnd()-0.5)*9,S*0.33,px+(rnd()-0.5)*9,S*0.66,px+(rnd()-0.5)*6,S); g.stroke(); }
        if (rnd()<0.8){ const kx=x+pw*(0.25+rnd()*0.5),ky=rnd()*S;
          for (let rr=7;rr>1;rr-=2){ g.strokeStyle="rgba(52,36,20,0.65)"; g.lineWidth=1.6;
            g.beginPath();g.ellipse(kx,ky,rr*0.7,rr,0,0,6.29);g.stroke(); } }
        g.fillStyle="rgba(34,24,14,0.85)"; g.fillRect(x,0,3,S);
        g.fillStyle="rgba(255,240,210,0.18)"; g.fillRect(x+3,0,2,S);
        for (const ny of [16,S-16]){ g.fillStyle="rgba(40,38,34,0.9)";
          g.beginPath();g.arc(x+pw/2,ny,3,0,6.29);g.fill(); }
      }
      blotch(g,S,10,["rgba(150,146,132,0.35)","rgba(70,52,34,0.4)"],0.35); }, { bump:2.6 });
    T.bark = makeTex(256,(g,S)=>{
      g.fillStyle="#5c4832"; g.fillRect(0,0,S,S);
      for (let x=0;x<S;x+=15+rnd()*13){
        g.fillStyle=["#6e5840","#54402c","#7a6448","#4a3826"][(rnd()*4)|0];
        g.fillRect(x,0,13+rnd()*11,S);
        g.fillStyle="rgba(24,16,10,0.8)"; g.fillRect(x,0,3,S);
        g.fillStyle="rgba(230,210,175,0.2)"; g.fillRect(x+3,0,2,S);
      }
      for (let i=0;i<90;i++){ let x=rnd()*S,y=rnd()*S;
        g.strokeStyle="rgba(28,20,12,0.75)"; g.lineWidth=1.6+rnd()*2.4;
        g.beginPath();g.moveTo(x,y);
        for (let k=0;k<4;k++){ x+=(rnd()-0.5)*10; y+=16+rnd()*26; g.lineTo(x,y); } g.stroke(); }
      speckle(g,S,1200,["#8a7452","#3c2c1c","#a08a64"],0.8,2.8,0.55); }, { bump:3.6 });
    T.palmTrunk = makeTex(256,(g,S)=>{
      g.fillStyle="#8a7354"; g.fillRect(0,0,S,S);
      const rh=S/7;
      for (let r=0;r<7;r++){
        g.fillStyle=["#967c5a","#7d6647","#a08862"][(rnd()*3)|0];
        g.fillRect(0,r*rh,S,rh-4);
        g.fillStyle="rgba(46,34,20,0.75)"; g.fillRect(0,r*rh+rh-5,S,5);
        g.fillStyle="rgba(255,240,205,0.25)"; g.fillRect(0,r*rh,S,3);
        for (let x=((r%2)*22);x<S;x+=44){
          g.fillStyle="rgba(60,46,30,0.55)";
          g.beginPath();g.moveTo(x,r*rh+rh-6);g.lineTo(x+20,r*rh+4);g.lineTo(x+40,r*rh+rh-6);g.fill();
        }
      }
      speckle(g,S,1500,["#6e583c","#c0a67c","#54432c"],0.8,2.8,0.55); }, { bump:3.4 });
    T.hay = makeTex(256,(g,S)=>{ g.fillStyle="#a89054"; g.fillRect(0,0,S,S);
      for(let i=0;i<3200;i++){ g.strokeStyle=["#c8ae6c","#8f7a42","#d8c284","#b49a5c"][(rnd()*4)|0];
        g.globalAlpha=0.55+rnd()*0.45; g.lineWidth=1.3;
        const x=rnd()*S,y=rnd()*S,a=rnd()*6.29,len=10+rnd()*26;
        g.beginPath();g.moveTo(x,y);g.lineTo(x+Math.cos(a)*len,y+Math.sin(a)*len*0.4);g.stroke(); }
      g.globalAlpha=1; }, { bump:2.2 });
    const camo = (base, cols, dust) => makeTex(512,(g,S)=>{
      g.fillStyle=base; g.fillRect(0,0,S,S);
      blotch(g,S,20,cols.map(c=>c+"aa"),0.5);
      for(let i=0;i<42;i++){ g.fillStyle=cols[(rnd()*cols.length)|0];
        g.globalAlpha=0.5+rnd()*0.4;
        const x=rnd()*S,y=rnd()*S,rx=34+rnd()*96,ry=22+rnd()*58,rot=rnd()*3;
        g.beginPath();
        for (let k=0;k<=9;k++){ const a=k/9*6.29, rr=1+(rnd()-0.5)*0.55;
          const px=x+Math.cos(a)*rx*rr, py=y+Math.sin(a)*ry*rr;
          if (k===0) g.moveTo(px,py); else g.lineTo(px,py); }
        g.fill(); }
      g.globalAlpha=1;
      /* panel lines + rivets + welds */
      g.strokeStyle="rgba(24,26,18,0.55)"; g.lineWidth=2.4;
      for (const fx of [0.24,0.52,0.79]){ g.beginPath();g.moveTo(S*fx,0);g.lineTo(S*fx,S);g.stroke(); }
      for (const fy of [0.34,0.68]){ g.beginPath();g.moveTo(0,S*fy);g.lineTo(S,S*fy);g.stroke(); }
      g.strokeStyle="rgba(255,250,230,0.16)"; g.lineWidth=1.2;
      for (const fx of [0.24,0.52,0.79]){ g.beginPath();g.moveTo(S*fx+2.4,0);g.lineTo(S*fx+2.4,S);g.stroke(); }
      for (let i=0;i<130;i++){ const onV=rnd()<0.5;
        const x=onV?S*[0.24,0.52,0.79][(rnd()*3)|0]+(rnd()<0.5?-8:8):rnd()*S;
        const y=onV?rnd()*S:S*[0.34,0.68][(rnd()*2)|0]+(rnd()<0.5?-8:8);
        g.fillStyle="rgba(30,32,22,0.75)"; g.beginPath();g.arc(x,y,2.6,0,6.29);g.fill();
        g.fillStyle="rgba(255,250,230,0.35)"; g.beginPath();g.arc(x-1,y-1.2,1.2,0,6.29);g.fill(); }
      /* scratches, chips, rust weep, dust film */
      for (let i=0;i<70;i++){ const x=rnd()*S,y=rnd()*S,a=rnd()*6.29,len=8+rnd()*54;
        g.strokeStyle=rnd()<0.55?"rgba(214,210,190,0.5)":"rgba(34,34,26,0.55)";
        g.lineWidth=0.9+rnd()*1.3; g.beginPath();g.moveTo(x,y);
        g.lineTo(x+Math.cos(a)*len,y+Math.sin(a)*len);g.stroke(); }
      streaks(g,S,20,"rgba(110,74,44,0.55)",0.5,0.4);
      speckle(g,S,4200,[dust,"rgba(30,30,22,0.6)","rgba(255,246,220,0.4)"],0.8,3,0.55);
      blotch(g,S,12,["rgba(150,128,88,0.4)"],0.35); }, { bump:2.0 });
    T.camo = camo("#767a5e", ["#646850","#84866a","#565c46","#8e9074","#6c7056"], "#b8a888");
    T.camoDesert = camo("#b8a076", ["#a48c62","#c4ae84","#978254","#d0ba92","#ac9668"], "#e2cfa4");
    T.track = makeTex(256,(g,S)=>{
      g.fillStyle="#2e2e2a"; g.fillRect(0,0,S,S);
      const lw=S/4;
      for (let i=0;i<4;i++){ const x=i*lw;
        const gr=g.createLinearGradient(x,0,x+lw,0);
        gr.addColorStop(0,"#23231f");gr.addColorStop(0.18,"#4c4c44");gr.addColorStop(0.5,"#5c5c52");
        gr.addColorStop(0.82,"#43433c");gr.addColorStop(1,"#20201c");
        g.fillStyle=gr; g.fillRect(x+2,5,lw-4,S-10);
        g.fillStyle="rgba(255,250,235,0.2)"; g.fillRect(x+4,7,lw-8,3);
        g.fillStyle="rgba(0,0,0,0.55)"; g.fillRect(x+4,S-12,lw-8,4);
        /* chevron grouser */
        g.strokeStyle="rgba(18,18,16,0.8)"; g.lineWidth=7;
        g.beginPath();g.moveTo(x+9,S*0.2);g.lineTo(x+lw/2,S*0.4);g.lineTo(x+lw-9,S*0.2);g.stroke();
        g.beginPath();g.moveTo(x+9,S*0.8);g.lineTo(x+lw/2,S*0.6);g.lineTo(x+lw-9,S*0.8);g.stroke();
        g.strokeStyle="rgba(230,224,200,0.28)"; g.lineWidth=2;
        g.beginPath();g.moveTo(x+9,S*0.2-4);g.lineTo(x+lw/2,S*0.4-4);g.lineTo(x+lw-9,S*0.2-4);g.stroke();
        /* centre guide horn + pin */
        g.fillStyle="#3a3a34"; g.fillRect(x+lw/2-8,S*0.42,16,S*0.16);
        g.fillStyle="#171714"; g.beginPath();g.arc(x+lw/2,S*0.5,5.4,0,6.29);g.fill();
        g.fillStyle="rgba(255,250,235,0.35)"; g.beginPath();g.arc(x+lw/2-2,S*0.5-2,2,0,6.29);g.fill();
      }
      speckle(g,S,2600,["#7a6440","#1c1c18","#9a8256","#5c4c32"],0.8,3.2,0.65); }, { bump:3.6 });
    T.foliage = makeTex(512,
      leafTexture(["#46543a","#525e46","#5e6a52","#6a765e","#768268","#828a72","#8e947c","#9a9e86"],
        "#4a3826", 1750, 29), { bump:0 });
    T.scrub = makeTex(512,
      leafTexture(["#565e36","#666e40","#76784a","#848254","#918a5c","#a09468","#6a7442","#aa9c72"],
        "#5c4a30", 1450, 28), { bump:0 });
    T.grassCard = makeTex(256,(g,S)=>{
      g.clearRect(0,0,S,S);
      for (let i=0;i<150;i++){
        const bx=S/2+(rnd()-0.5)*S*0.72, lean=(rnd()-0.5)*S*0.5;
        const h=S*(0.55+rnd()*0.45), w=2.2+rnd()*3.2;
        const col=["#55663a","#647446","#758452","#87955e","#9aa46c"][(rnd()*5)|0];
        g.fillStyle=col; g.globalAlpha=0.95;
        g.beginPath();
        g.moveTo(bx-w,S);
        g.quadraticCurveTo(bx-w*0.4+lean*0.4,S-h*0.6,bx+lean,S-h);
        g.quadraticCurveTo(bx+w*0.4+lean*0.4,S-h*0.6,bx+w,S);
        g.fill();
        if (rnd()<0.16){ g.fillStyle="#c9b878";
          g.beginPath();g.ellipse(bx+lean,S-h+4,3.4,9,lean*0.01,0,6.29);g.fill(); }
      }
      g.globalAlpha=1; }, { bump:0 });
    T.frond = makeTex(512,(g,S)=>{
      g.clearRect(0,0,S,S);
      const midY=S*0.5;
      /* leaflets first, midrib over */
      for (let t=0.03;t<0.99;t+=0.016){
        const x=t*S, y=midY+Math.sin(t*2.2)*S*0.03;
        const len=S*0.42*Math.sin(Math.min(1,t*1.15)*Math.PI*0.62)*(1-t*0.35);
        for (const sd of [-1,1]){
          const tipX=x+len*0.52, tipY=y+sd*len;
          const col=["#4a5a3c","#566646","#627252","#6e7e5c","#7a8866"][(rnd()*5)|0];
          g.fillStyle=col; g.globalAlpha=0.96;
          g.beginPath();
          g.moveTo(x,y);
          g.quadraticCurveTo(x+len*0.3,y+sd*len*0.55,tipX,tipY);
          g.quadraticCurveTo(x+len*0.34,y+sd*len*0.5,x+7,y+sd*5);
          g.fill();
        }
      }
      g.globalAlpha=1;
      g.strokeStyle="#7a8c4c"; g.lineWidth=7; g.lineCap="round";
      g.beginPath(); g.moveTo(0,midY);
      g.quadraticCurveTo(S*0.5,midY+S*0.03,S,midY+Math.sin(2.2)*S*0.03); g.stroke();
      g.strokeStyle="rgba(255,255,220,0.35)"; g.lineWidth=2.4;
      g.beginPath(); g.moveTo(0,midY-3);
      g.quadraticCurveTo(S*0.5,midY+S*0.03-3,S,midY+Math.sin(2.2)*S*0.03-3); g.stroke(); }, { bump:0 });
    T.soft = makeTex(128,(g,S)=>{ const gr=g.createRadialGradient(S/2,S/2,2,S/2,S/2,S/2);
      gr.addColorStop(0,"rgba(255,255,255,1)"); gr.addColorStop(0.55,"rgba(255,255,255,0.45)");
      gr.addColorStop(1,"rgba(255,255,255,0)"); g.fillStyle=gr; g.fillRect(0,0,S,S); }, { bump:0 });
    T.smoke = makeTex(256,(g,S)=>{
      g.clearRect(0,0,S,S);
      for (let i=0;i<90;i++){
        const a=rnd()*6.29, r=Math.sqrt(rnd())*S*0.34;
        const x=S/2+Math.cos(a)*r, y=S/2+Math.sin(a)*r, rad=S*(0.08+rnd()*0.17);
        const gr=g.createRadialGradient(x,y,1,x,y,rad);
        const v=200+(rnd()*55|0);
        gr.addColorStop(0,"rgba("+v+","+v+","+v+",0.32)");
        gr.addColorStop(1,"rgba("+v+","+v+","+v+",0)");
        g.fillStyle=gr; g.beginPath();g.arc(x,y,rad,0,6.29);g.fill();
      } }, { bump:0 });
    T.flash = makeTex(128,(g,S)=>{ g.clearRect(0,0,S,S);
      const gr=g.createRadialGradient(S/2,S/2,1,S/2,S/2,S/2);
      gr.addColorStop(0,"rgba(255,252,230,1)"); gr.addColorStop(0.25,"rgba(255,190,90,0.9)");
      gr.addColorStop(0.6,"rgba(255,110,40,0.35)"); gr.addColorStop(1,"rgba(255,80,30,0)");
      g.fillStyle=gr; g.fillRect(0,0,S,S);
      g.fillStyle="rgba(255,230,170,0.85)";
      for(let i=0;i<8;i++){ const a=i/8*6.29+0.4, len=S*(0.32+((i*37)%10)/38);
        g.beginPath(); g.moveTo(S/2,S/2);
        g.lineTo(S/2+Math.cos(a-0.09)*len*0.4,S/2+Math.sin(a-0.09)*len*0.4);
        g.lineTo(S/2+Math.cos(a)*len,S/2+Math.sin(a)*len);
        g.lineTo(S/2+Math.cos(a+0.09)*len*0.4,S/2+Math.sin(a+0.09)*len*0.4); g.fill(); } }, { bump:0 });
    T.water = makeTex(256,(g,S)=>{
      noiseFill(g,S,[[0,[38,86,104]],[0.5,[54,112,132]],[1,[84,144,160]]],6,4,14);
      g.strokeStyle="rgba(225,248,252,0.5)"; g.lineWidth=1.6;
      for(let i=0;i<130;i++){const y=rnd()*S,x=rnd()*S;
        g.globalAlpha=0.25+rnd()*0.5;
        g.beginPath();g.moveTo(x,y);g.lineTo(x+16+rnd()*44,y+(rnd()-0.5)*4);g.stroke();}
      g.globalAlpha=1; }, { bump:1.6 });
    return T;
  }

  /* ---------- shaders ---------- */
  const VS = `
    attribute vec3 aPos; attribute vec3 aNorm; attribute vec2 aUv;
    attribute vec4 aCol; attribute vec4 aTan;
    uniform mat4 uMVP; uniform mat4 uLightMVP;
    uniform float uTime; uniform float uSway;
    varying vec3 vPos; varying vec3 vNorm; varying vec2 vUv;
    varying vec4 vCol; varying vec4 vShadow; varying vec3 vTan;
    void main(){
      vec3 pos=aPos;
      if(uSway>0.001 && aTan.w>0.001){
        float ph=uTime*1.7+aPos.x*0.045+aPos.z*0.062;
        float gust=0.65+0.35*sin(uTime*0.43+aPos.x*0.008+aPos.z*0.011);
        pos.x+=sin(ph)*2.1*aTan.w*uSway*gust;
        pos.z+=cos(ph*0.83+1.3)*1.5*aTan.w*uSway*gust;
        pos.y+=sin(ph*1.31)*0.55*aTan.w*uSway;
      }
      vPos=pos; vNorm=aNorm; vUv=aUv; vCol=aCol; vTan=aTan.xyz;
      vShadow=uLightMVP*vec4(pos,1.0);
      gl_Position=uMVP*vec4(pos,1.0); }`;
  const FS = `
    precision highp float;
    uniform sampler2D uTex; uniform sampler2D uNorm; uniform sampler2D uShadow;
    uniform vec3 uCam; uniform vec3 uSunDir; uniform vec3 uSunCol;
    uniform vec3 uSkyCol; uniform vec3 uGroundCol;
    uniform vec3 uFogCol; uniform float uFogNear; uniform float uFogFar;
    uniform float uAlphaTest; uniform float uUnlit; uniform float uSpec;
    uniform float uEmissive; uniform float uFogScale; uniform float uShadowOn;
    uniform float uTime; uniform float uWater; uniform vec2 uRes; uniform float uGrade;
    uniform float uBump; uniform float uRough; uniform float uLeaf;
    uniform float uSkyMode; uniform float uLinearOut; uniform float uCloudAmt;
    uniform vec4 uFlash; uniform vec3 uFlashPos;
    varying vec3 vPos; varying vec3 vNorm; varying vec2 vUv;
    varying vec4 vCol; varying vec4 vShadow; varying vec3 vTan;
    float hash21(vec2 p){ p=fract(p*vec2(234.34,435.345));
      p+=dot(p,p+34.23); return fract(p.x*p.y); }
    float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p);
      f=f*f*(3.0-2.0*f);
      float a=hash21(i), b=hash21(i+vec2(1.0,0.0));
      float c=hash21(i+vec2(0.0,1.0)), d=hash21(i+vec2(1.0,1.0));
      return mix(mix(a,b,f.x),mix(c,d,f.x),f.y); }
    float fbm(vec2 p){ float v=0.0, a=0.55;
      for(int i=0;i<4;i++){ v+=a*vnoise(p); p=p*2.03+vec2(17.3,9.1); a*=0.52; }
      return v; }
    float shadowFactor(vec3 N){
      if(uShadowOn<0.5) return 1.0;
      vec3 p=vShadow.xyz/vShadow.w;
      p=p*0.5+0.5;
      if(p.x<0.0||p.x>1.0||p.y<0.0||p.y>1.0||p.z>1.0) return 1.0;
      float bias=0.0007+0.0016*(1.0-max(dot(N,uSunDir),0.0));
      float texel=1.0/${"$"}{SHADOW_TEXEL};
      float rot=hash21(gl_FragCoord.xy)*6.2831;
      float cr=cos(rot), sr=sin(rot);
      float sum=0.0;
      for(int i=0;i<8;i++){
        float fi=float(i);
        vec2 off=vec2(cos(fi*2.4),sin(fi*2.4))*(0.6+fi*0.22);
        off=mat2(cr,-sr,sr,cr)*off*texel*1.3;
        float d=texture2D(uShadow,p.xy+off).r;
        sum+=(p.z-bias<=d)?1.0:0.0;
      }
      return mix(0.05,1.0,sum/8.0);
    }
    vec3 aces(vec3 x){ return clamp((x*(2.51*x+0.03))/(x*(2.43*x+0.59)+0.14),0.0,1.0); }
    void main(){
      vec3 V=normalize(uCam-vPos);
      if(uSkyMode>0.5){
        vec3 dir=normalize(vPos-uCam);
        float h=clamp(dir.y,-0.06,1.0);
        vec3 zen=uSkyCol*1.9;
        vec3 hor=uFogCol*1.06;
        vec3 col=mix(hor,zen,pow(clamp(h*2.15,0.0,1.0),0.55));
        float sd=max(dot(dir,uSunDir),0.0);
        col+=vec3(1.0,0.86,0.64)*pow(sd,7.0)*0.26;
        col+=vec3(1.0,0.9,0.72)*pow(sd,90.0)*0.8;
        col+=vec3(1.0,0.92,0.78)*smoothstep(0.99925,0.99965,sd)*4.2;
        if(dir.y>0.012 && uCloudAmt>0.01){
          vec2 cuv=dir.xz/(dir.y+0.14)*1.35+vec2(uTime*0.0045,uTime*0.0016);
          float cl=fbm(cuv*1.7);
          float cov=smoothstep(0.56,0.78,cl)*uCloudAmt;
          float shade=fbm(cuv*1.7+vec2(0.32,0.1));
          vec3 cloudCol=mix(vec3(0.42,0.46,0.55),vec3(1.28,1.22,1.12),
            clamp(0.35+(cl-shade)*2.6+sd*0.35,0.0,1.0));
          float fade=smoothstep(0.012,0.16,dir.y);
          col=mix(col,cloudCol,cov*fade*0.88);
        }
        if(uLinearOut>0.5){ gl_FragColor=vec4(col*0.55,1.0); }
        else { vec3 sc=aces(col*1.05);
          gl_FragColor=vec4(sqrt(sc)*(0.93+0.07*sc),1.0); }
        return;
      }
      vec4 tex=texture2D(uTex,vUv);
      vec3 texLin=tex.rgb*tex.rgb*(0.55+0.45*tex.rgb);
      vec3 colLin=max(vCol.rgb,vec3(0.0));
      colLin=colLin*colLin*(0.55+0.45*colLin);
      vec4 base=vec4(texLin*colLin,tex.a*vCol.a);
      if(base.a<uAlphaTest) discard;
      vec3 N=normalize(vNorm);
      if(!gl_FrontFacing && uLeaf>0.5) N=-N;
      if(uBump>0.001){
        vec3 nt=texture2D(uNorm,vUv).rgb*2.0-1.0;
        vec3 T=vTan-N*dot(N,vTan);
        float tl=length(T);
        if(tl>0.001){
          T/=tl;
          vec3 B=cross(N,T);
          N=normalize(T*nt.x*uBump+B*nt.y*uBump+N*max(nt.z,0.25));
        }
      }
      if(uWater>0.5){
        float w1=sin(vPos.x*0.11+uTime*1.9)+sin(vPos.z*0.13-uTime*1.5);
        float w2=cos(vPos.x*0.045-uTime*0.9)+cos(vPos.z*0.06+uTime*1.15);
        N=normalize(N+vec3(w1*0.055,0.0,w2*0.055));
      }
      float ndlRaw=dot(N,uSunDir);
      float wrap=mix(0.04,0.72,uLeaf);
      float diffuse=clamp((ndlRaw+wrap)/(1.0+wrap),0.0,1.0);
      vec3 hemi=mix(uGroundCol,uSkyCol,clamp(N.y*0.5+0.5,0.0,1.0));
      float sh=shadowFactor(N);
      float ao=0.7+0.3*clamp(N.y*0.5+0.5,0.0,1.0);
      vec3 col=base.rgb*(hemi*ao*(1.0+uLeaf*0.35)+uSunCol*diffuse*sh);
      float rim=pow(1.0-max(dot(N,V),0.0),3.0);
      col+=uSkyCol*rim*0.22*(0.35+0.65*sh)*(1.0-uLeaf*0.6);
      /* sun shining through leaves */
      float th=clamp(dot(V,-uSunDir),0.0,1.0);
      float through=th*th*th*uLeaf;
      col+=base.rgb*uSunCol*through*0.85*sh;
      /* specular: tight sun glint, fresnel-weighted */
      vec3 H=normalize(uSunDir+V);
      float ndh=max(dot(N,H),0.0);
      float fr=1.0-max(dot(H,V),0.0);
      float fres=0.035+0.965*fr*fr*fr*fr*fr;
      float spec=pow(ndh,mix(240.0,10.0,uRough))*uSpec*fres*sh*clamp(ndlRaw*3.0,0.0,1.0);
      col+=uSunCol*spec*2.4;
      if(uWater>0.5){
        float wfr=1.0-max(dot(N,V),0.0);
        float wf=wfr*wfr*wfr;
        col=mix(col,uSkyCol*1.75+uFogCol*0.35,clamp(wf*0.85+0.12,0.0,1.0));
        col+=uSunCol*pow(ndh,320.0)*2.6*sh;
      }
      /* muzzle / explosion point light */
      if(uFlash.w>0.001){
        vec3 Ld=uFlashPos-vPos;
        float fd=length(Ld);
        float att=uFlash.w/(1.0+fd*fd*0.0011);
        col+=base.rgb*uFlash.rgb*att*max(dot(N,Ld/max(fd,0.001)),0.12);
        col+=uFlash.rgb*att*0.05;
      }
      col=mix(col,base.rgb*(1.0+uEmissive),uUnlit);
      /* distance + height haze with warm sun inscatter */
      float dist=length(uCam-vPos);
      float fogF=clamp((dist-uFogNear)/(uFogFar-uFogNear),0.0,1.0);
      fogF=fogF*fogF*(3.0-2.0*fogF);
      fogF*=exp(-max(vPos.y-10.0,0.0)*0.0011);
      float sa=max(dot(-V,uSunDir),0.0);
      float sunAmt=sa*sa*sa*sa;
      vec3 fogCol=mix(uFogCol,vec3(1.02,0.88,0.68),sunAmt*0.38);
      col=mix(col,fogCol,clamp(fogF*uFogScale,0.0,1.0));
      if(uLinearOut>0.5){
        gl_FragColor=vec4(col*0.55,base.a);
      } else {
        col=aces(col*1.12);
        col=sqrt(col)*(0.93+0.07*col);
        float lum=dot(col,vec3(0.299,0.587,0.114));
        col=mix(vec3(lum),col,0.96);
        vec2 q=gl_FragCoord.xy/uRes-0.5;
        col*=1.0-dot(q,q)*0.5*uGrade;
        gl_FragColor=vec4(col,base.a);
      }
    }`;
  const DEPTH_VS = `attribute vec3 aPos; uniform mat4 uMVP;
    void main(){ gl_Position=uMVP*vec4(aPos,1.0); }`;
  const DEPTH_FS = `precision mediump float; void main(){ gl_FragColor=vec4(1.0); }`;
  const POST_VS = `attribute vec2 aPos; varying vec2 vUv;
    void main(){ vUv=aPos*0.5+0.5; gl_Position=vec4(aPos,0.0,1.0); }`;
  const POST_FS = `
    precision highp float;
    uniform sampler2D uTex; uniform vec2 uRes;
    uniform float uTime; uniform float uGrade; uniform float uHeat; uniform float uExposure;
    varying vec2 vUv;
    vec3 aces(vec3 x){ return clamp((x*(2.51*x+0.03))/(x*(2.43*x+0.59)+0.14),0.0,1.0); }
    float hash21(vec2 p){ p=fract(p*vec2(234.34,435.345));
      p+=dot(p,p+34.23); return fract(p.x*p.y); }
    void main(){
      vec2 uv=vUv;
      if(uHeat>0.01){
        float band=smoothstep(0.72,0.3,uv.y)*smoothstep(0.02,0.2,uv.y);
        uv.x+=sin(uv.y*260.0+uTime*9.0+sin(uv.x*40.0)*2.0)*0.00085*uHeat*band;
        uv.y+=cos(uv.x*220.0+uTime*7.0)*0.00045*uHeat*band;
      }
      vec2 dir=uv-0.5;
      float r2=dot(dir,dir);
      vec2 ca=dir*r2*0.0035;
      vec3 col;
      col.r=texture2D(uTex,uv+ca).r;
      col.g=texture2D(uTex,uv).g;
      col.b=texture2D(uTex,uv-ca).b;
      col/=0.55;
      /* gentle unsharp */
      vec2 px=1.0/uRes;
      vec3 blur=(texture2D(uTex,uv+vec2(px.x,0.0)).rgb+
                 texture2D(uTex,uv-vec2(px.x,0.0)).rgb+
                 texture2D(uTex,uv+vec2(0.0,px.y)).rgb+
                 texture2D(uTex,uv-vec2(0.0,px.y)).rgb)*0.25/0.55;
      col+=(col-blur)*0.32;
      /* bloom-lite: thresholded wide taps (sun, flashes, glints) */
      vec3 bloom=vec3(0.0);
      for(int i=0;i<12;i++){
        float fi=float(i);
        vec2 off=vec2(cos(fi*2.4),sin(fi*2.4))*(2.0+fi*1.15)*px*2.2;
        vec3 t=texture2D(uTex,uv+off).rgb/0.55;
        bloom+=max(t-vec3(0.92),vec3(0.0));
      }
      col+=bloom*(0.5/12.0);
      col=aces(col*uExposure);
      col=sqrt(col)*(0.93+0.07*col);
      float lum=dot(col,vec3(0.299,0.587,0.114));
      col=mix(vec3(lum),col,0.94);
      col*=vec3(1.015,1.0,0.99);
      col*=1.0-r2*0.62*uGrade;
      col+=(hash21(gl_FragCoord.xy+fract(uTime)*371.0)-0.5)*0.028*uGrade;
      gl_FragColor=vec4(col,1.0);
    }`;
  function compile(type, src) {
    const sh = gl.createShader(type); gl.shaderSource(sh, src); gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
    return sh;
  }
  function program(vs, fs) {
    const p = gl.createProgram();
    gl.attachShader(p, compile(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
    gl.bindAttribLocation(p, 0, "aPos"); gl.bindAttribLocation(p, 1, "aNorm");
    gl.bindAttribLocation(p, 2, "aUv"); gl.bindAttribLocation(p, 3, "aCol");
    gl.bindAttribLocation(p, 4, "aTan");
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    return p;
  }

  /* ---------- geometry builders (world-space, merged per material) ---------- */
  const STRIDE = 16;
  function Builder(dynamic) {
    this.dynamic = !!dynamic;
    this.data = dynamic ? new Float32Array(1 << 15) : [];
    this.n = 0; /* floats used */
  }
  Builder.prototype.reset = function () { this.n = 0; if (!this.dynamic) this.data.length = 0; };
  Builder.prototype.vert = function (x, y, z, nx, ny, nz, u, v, c, tan, sway) {
    tan = tan || [1, 0, 0]; sway = sway || 0;
    if (this.dynamic) {
      if (this.n + STRIDE > this.data.length) {
        const nd = new Float32Array(this.data.length * 2); nd.set(this.data); this.data = nd;
      }
      const d = this.data, i = this.n;
      d[i]=x; d[i+1]=y; d[i+2]=z; d[i+3]=nx; d[i+4]=ny; d[i+5]=nz;
      d[i+6]=u; d[i+7]=v; d[i+8]=c[0]; d[i+9]=c[1]; d[i+10]=c[2]; d[i+11]=c[3];
      d[i+12]=tan[0]; d[i+13]=tan[1]; d[i+14]=tan[2]; d[i+15]=sway;
      this.n += STRIDE;
    } else {
      this.data.push(x,y,z,nx,ny,nz,u,v,c[0],c[1],c[2],c[3],tan[0],tan[1],tan[2],sway);
      this.n += STRIDE;
    }
  };
  Builder.prototype.count = function () { return this.n / STRIDE; };

  /* transform stack: basis axes + origin (local x fwd, y up, z right) */
  let TF = { o:[0,0,0], x:[1,0,0], y:[0,1,0], z:[0,0,1] };
  const tfStack = [];
  function tfPush(o, x, y, z) { tfStack.push(TF); TF = { o, x, y, z }; }
  function tfPop() { TF = tfStack.pop(); }
  function tfAt(x, y, angle, pitch, roll) { /* game coords + hull angle + body pitch/roll */
    const cp = Math.cos(pitch || 0);
    const f = [Math.cos(angle) * cp, Math.sin(pitch || 0), Math.sin(angle) * cp];
    const r0 = [-Math.sin(angle), 0, Math.cos(angle)];
    const up0 = vnorm(vcross(r0, f));
    const cr = Math.cos(roll || 0), sr = Math.sin(roll || 0);
    const r = [r0[0] * cr + up0[0] * sr, r0[1] * cr + up0[1] * sr, r0[2] * cr + up0[2] * sr];
    const up = vnorm(vcross(r, f));
    return { o:[x, elevationAt(x, y), y], x:f, y:up, z:r };
  }
  /* track box whose tread texture scrolls with that track's ground
     travel, so tread speed matches ground speed exactly per side */
  function trackBox(cx, cy, cz, sx, sy, sz, col, tread) {
    const x0=cx-sx/2, x1=cx+sx/2, y0=cy-sy/2, y1=cy+sy/2, z0=cz-sz/2, z1=cz+sz/2;
    const us=26, u0=(tread||0)/us, u1=(sx+(tread||0))/us;
    quad("track",[x0,y0,z1],[x1,y0,z1],[x1,y1,z1],[x0,y1,z1],col,[u0,0,u1,sy/us]);
    quad("track",[x1,y0,z0],[x0,y0,z0],[x0,y1,z0],[x1,y1,z0],col,[u1,0,u0,sy/us]);
    quad("track",[x1,y0,z1],[x1,y0,z0],[x1,y1,z0],[x1,y1,z1],col,[0,0,sz/us,sy/us]);
    quad("track",[x0,y0,z0],[x0,y0,z1],[x0,y1,z1],[x0,y1,z0],col,[0,0,sz/us,sy/us]);
    quad("track",[x0,y1,z1],[x1,y1,z1],[x1,y1,z0],[x0,y1,z0],col,[u0,0,u1,sz/us]);
    quad("track",[x0,y0,z0],[x1,y0,z0],[x1,y0,z1],[x0,y0,z1],col,[u0,0,u1,sz/us]);
  }
  function tfLocal(o, ax, ay, az) {
    const P = (v) => [
      TF.o[0] + TF.x[0]*v[0] + TF.y[0]*v[1] + TF.z[0]*v[2],
      TF.o[1] + TF.x[1]*v[0] + TF.y[1]*v[1] + TF.z[1]*v[2],
      TF.o[2] + TF.x[2]*v[0] + TF.y[2]*v[1] + TF.z[2]*v[2]];
    const D = (v) => vnorm([
      TF.x[0]*v[0] + TF.y[0]*v[1] + TF.z[0]*v[2],
      TF.x[1]*v[0] + TF.y[1]*v[1] + TF.z[1]*v[2],
      TF.x[2]*v[0] + TF.y[2]*v[1] + TF.z[2]*v[2]]);
    tfPush(P(o), D(ax), D(ay), D(az));
  }
  const rotZ = (a) => { const c=Math.cos(a), s=Math.sin(a); return [[c,s,0],[-s,c,0],[0,0,1]]; };
  const rotX = (a) => { const c=Math.cos(a), s=Math.sin(a); return [[1,0,0],[0,c,s],[0,-s,c]]; };
  const rotY = (a) => { const c=Math.cos(a), s=Math.sin(a); return [[c,0,-s],[0,1,0],[s,0,c]]; };

  let SET = null; /* current builder set {matName: Builder} */
  function B(mat) { return SET[mat] || (SET[mat] = new Builder(SET._dyn)); }
  function wp(p) {
    return [TF.o[0]+TF.x[0]*p[0]+TF.y[0]*p[1]+TF.z[0]*p[2],
            TF.o[1]+TF.x[1]*p[0]+TF.y[1]*p[1]+TF.z[1]*p[2],
            TF.o[2]+TF.x[2]*p[0]+TF.y[2]*p[1]+TF.z[2]*p[2]];
  }
  function quad(mat, a, b, c, d, col, uv, opt) {
    const A=wp(a), Bp=wp(b), C=wp(c), D=wp(d);
    let n = vnorm(vcross(vsub(Bp,A), vsub(D,A)));
    if (opt && opt.n) {
      const ln = opt.n;
      n = vnorm([TF.x[0]*ln[0]+TF.y[0]*ln[1]+TF.z[0]*ln[2],
                 TF.x[1]*ln[0]+TF.y[1]*ln[1]+TF.z[1]*ln[2],
                 TF.x[2]*ln[0]+TF.y[2]*ln[1]+TF.z[2]*ln[2]]);
    }
    const tan = vnorm(vsub(Bp, A));
    const u = uv || [0,0,1,1];
    const sw = (opt && opt.sway) || [0,0,0,0];
    const bd = B(mat);
    bd.vert(A[0],A[1],A[2],n[0],n[1],n[2],u[0],u[1],col,tan,sw[0]);
    bd.vert(Bp[0],Bp[1],Bp[2],n[0],n[1],n[2],u[2],u[1],col,tan,sw[1]);
    bd.vert(C[0],C[1],C[2],n[0],n[1],n[2],u[2],u[3],col,tan,sw[2]);
    bd.vert(A[0],A[1],A[2],n[0],n[1],n[2],u[0],u[1],col,tan,sw[0]);
    bd.vert(C[0],C[1],C[2],n[0],n[1],n[2],u[2],u[3],col,tan,sw[2]);
    bd.vert(D[0],D[1],D[2],n[0],n[1],n[2],u[0],u[3],col,tan,sw[3]);
  }
  function tri(mat, a, b, c, col, uv, opt) {
    const A=wp(a), Bp=wp(b), C=wp(c);
    let n = vnorm(vcross(vsub(Bp,A), vsub(C,A)));
    if (opt && opt.n) {
      const ln = opt.n;
      n = vnorm([TF.x[0]*ln[0]+TF.y[0]*ln[1]+TF.z[0]*ln[2],
                 TF.x[1]*ln[0]+TF.y[1]*ln[1]+TF.z[1]*ln[2],
                 TF.x[2]*ln[0]+TF.y[2]*ln[1]+TF.z[2]*ln[2]]);
    }
    const tan = vnorm(vsub(Bp, A));
    const u = uv || [[0,0],[1,0],[0.5,1]];
    const sw = (opt && opt.sway) || [0,0,0];
    const bd = B(mat);
    bd.vert(A[0],A[1],A[2],n[0],n[1],n[2],u[0][0],u[0][1],col,tan,sw[0]);
    bd.vert(Bp[0],Bp[1],Bp[2],n[0],n[1],n[2],u[1][0],u[1][1],col,tan,sw[1]);
    bd.vert(C[0],C[1],C[2],n[0],n[1],n[2],u[2][0],u[2][1],col,tan,sw[2]);
  }
  /* axis-aligned box in local space; uvScale = world units per texture tile */
  function box(mat, cx, cy, cz, sx, sy, sz, col, uvScale, topMat, topCol) {
    const x0=cx-sx/2, x1=cx+sx/2, y0=cy-sy/2, y1=cy+sy/2, z0=cz-sz/2, z1=cz+sz/2;
    const us = uvScale || 64;
    quad(mat,[x0,y0,z1],[x1,y0,z1],[x1,y1,z1],[x0,y1,z1],col,[0,0,sx/us,sy/us]);       /* +z */
    quad(mat,[x1,y0,z0],[x0,y0,z0],[x0,y1,z0],[x1,y1,z0],col,[0,0,sx/us,sy/us]);       /* -z */
    quad(mat,[x1,y0,z1],[x1,y0,z0],[x1,y1,z0],[x1,y1,z1],col,[0,0,sz/us,sy/us]);       /* +x */
    quad(mat,[x0,y0,z0],[x0,y0,z1],[x0,y1,z1],[x0,y1,z0],col,[0,0,sz/us,sy/us]);       /* -x */
    quad(topMat||mat,[x0,y1,z1],[x1,y1,z1],[x1,y1,z0],[x0,y1,z0],topCol||col,[0,0,sx/us,sz/us]); /* top */
    quad(mat,[x0,y0,z0],[x1,y0,z0],[x1,y0,z1],[x0,y0,z1],col,[0,0,sx/us,sz/us]);       /* bottom */
  }
  /* tapered box: bottom rect (sx0,sz0) at y0, top rect offset (ox,oz) at y1 */
  function tapered(mat, cx, cz, y0, y1, sx0, sz0, sx1, sz1, ox, oz, col, uvScale, topMat) {
    const b=[[-sx0/2,y0,-sz0/2],[sx0/2,y0,-sz0/2],[sx0/2,y0,sz0/2],[-sx0/2,y0,sz0/2]];
    const t=[[-sx1/2+ox,y1,-sz1/2+oz],[sx1/2+ox,y1,-sz1/2+oz],[sx1/2+ox,y1,sz1/2+oz],[-sx1/2+ox,y1,sz1/2+oz]];
    for (let i=0;i<4;i++){ const j=(i+1)%4;
      const bp=b[i].map((v,k)=>k===1?v:v+(k===0?cx:cz)), bq=b[j].map((v,k)=>k===1?v:v+(k===0?cx:cz));
      const tp=t[i].map((v,k)=>k===1?v:v+(k===0?cx:cz)), tq=t[j].map((v,k)=>k===1?v:v+(k===0?cx:cz));
      quad(mat,bq,bp,tp,tq,col,[0,0,1,(y1-y0)/(uvScale||64)]);
    }
    const tc=t.map((p)=>[p[0]+cx,p[1],p[2]+cz]);
    quad(topMat||mat,tc[3],tc[2],tc[1],tc[0],col,[0,0,sx1/(uvScale||64),sz1/(uvScale||64)]);
  }
  function cyl(mat, cx, cy, cz, r0, r1, h, seg, col, uvScale, capTop) {
    const us = uvScale || 48;
    for (let i=0;i<seg;i++){
      const a0=i/seg*Math.PI*2, a1=(i+1)/seg*Math.PI*2;
      quad(mat,
        [cx+Math.cos(a1)*r0,cy-h/2,cz+Math.sin(a1)*r0],
        [cx+Math.cos(a0)*r0,cy-h/2,cz+Math.sin(a0)*r0],
        [cx+Math.cos(a0)*r1,cy+h/2,cz+Math.sin(a0)*r1],
        [cx+Math.cos(a1)*r1,cy+h/2,cz+Math.sin(a1)*r1],
        col,[i/seg*2*Math.PI*r0/us,0,(i+1)/seg*2*Math.PI*r0/us,h/us]);
    }
    if (capTop !== false) {
      for (let i=0;i<seg;i++){
        const a0=i/seg*Math.PI*2, a1=(i+1)/seg*Math.PI*2;
        tri(mat,[cx,cy+h/2,cz],
          [cx+Math.cos(a1)*r1,cy+h/2,cz+Math.sin(a1)*r1],
          [cx+Math.cos(a0)*r1,cy+h/2,cz+Math.sin(a0)*r1],col,
          [[0.5,0.5],[0.5+Math.cos(a1)/2,0.5+Math.sin(a1)/2],[0.5+Math.cos(a0)/2,0.5+Math.sin(a0)/2]]);
      }
    }
  }
  function sphere(mat, cx, cy, cz, rx, ry, rz, seg, rings, col, jitter, uvScale) {
    const us = uvScale || 64;
    const pt = (i, j) => {
      const phi = j/rings*Math.PI, th = i/seg*Math.PI*2;
      let jr = 1;
      if (jitter) jr = 1 + (hash(i*3.7+cx*0.01, j*5.3+cz*0.01)-0.5)*jitter;
      return [cx+Math.sin(phi)*Math.cos(th)*rx*jr, cy+Math.cos(phi)*ry*jr, cz+Math.sin(phi)*Math.sin(th)*rz*jr];
    };
    for (let j=0;j<rings;j++) for (let i=0;i<seg;i++) {
      quad(mat, pt(i+1,j+1), pt(i,j+1), pt(i,j), pt(i+1,j), col,
        [i/seg*rx*2/us, j/rings*ry*2/us, (i+1)/seg*rx*2/us, (j+1)/rings*ry*2/us]);
    }
  }
  function disc(mat, cx, cy, cz, r, col, seg) {
    seg = seg || 20;
    for (let i=0;i<seg;i++){
      const a0=i/seg*Math.PI*2, a1=(i+1)/seg*Math.PI*2;
      tri(mat,[cx,cy,cz],[cx+Math.cos(a1)*r,cy,cz+Math.sin(a1)*r],
        [cx+Math.cos(a0)*r,cy,cz+Math.sin(a0)*r],col,
        [[0.5,0.5],[0.5+Math.cos(a0)/2,0.5+Math.sin(a0)/2],[0.5+Math.cos(a1)/2,0.5+Math.sin(a1)/2]]);
    }
  }
  function ringFlat(mat, cx, cy, cz, r0, r1, col, seg) {
    seg = seg || 40;
    for (let i=0;i<seg;i++){
      const a0=i/seg*Math.PI*2, a1=(i+1)/seg*Math.PI*2;
      quad(mat,
        [cx+Math.cos(a0)*r0,cy,cz+Math.sin(a0)*r0],
        [cx+Math.cos(a1)*r0,cy,cz+Math.sin(a1)*r0],
        [cx+Math.cos(a1)*r1,cy,cz+Math.sin(a1)*r1],
        [cx+Math.cos(a0)*r1,cy,cz+Math.sin(a0)*r1],col,[0,0,1,1]);
    }
  }
  /* billboard quad facing camera (particles, flashes, clouds) */
  function billboard(mat, x, y, z, size, col, rot, sizeY) {
    const r = camRight, u = camUp;
    const cr = Math.cos(rot||0), sr = Math.sin(rot||0);
    const rx = (r[0]*cr+u[0]*sr)*size, ry = (r[1]*cr+u[1]*sr)*size, rz = (r[2]*cr+u[2]*sr)*size;
    const sy = sizeY == null ? size : sizeY;
    const ux = (-r[0]*sr+u[0]*cr)*sy, uy = (-r[1]*sr+u[1]*cr)*sy, uz = (-r[2]*sr+u[2]*cr)*sy;
    const bd = B(mat);
    const P = [[x-rx-ux,y-ry-uy,z-rz-uz,0,0],[x+rx-ux,y+ry-uy,z+rz-uz,1,0],
               [x+rx+ux,y+ry+uy,z+rz+uz,1,1],[x-rx+ux,y-ry+uy,z-rz+uz,0,1]];
    const idx = [0,1,2,0,2,3];
    for (const i of idx) { const p=P[i];
      bd.vert(p[0],p[1],p[2],-camFwd[0],-camFwd[1],-camFwd[2],p[3],p[4],col,camRight,0); }
  }
  let camFwd = [0,0,1];

  /* ---------- foliage & rock helpers: alpha leaf-cards, never blobs ---------- */
  const shadeCol = (c, f) => [c[0]*f, c[1]*f, c[2]*f, c[3] == null ? 1 : c[3]];
  /* one leaf card: centre (cx,cy,cz) local, w x h, yaw ang, tilt from vertical */
  function leafCard(mat, cx, cy, cz, w, h, ang, tilt, col, sway) {
    const ca = Math.cos(ang), sa = Math.sin(ang);
    const ux = ca, uz = sa;                              /* card right */
    const vx = -sa * Math.sin(tilt), vy = Math.cos(tilt), vz = ca * Math.sin(tilt); /* card up */
    const P = (su, sv) => [cx + ux*w/2*su + vx*h/2*sv,
                           cy + vy*h/2*sv,
                           cz + uz*w/2*su + vz*h/2*sv];
    const sw = sway == null ? 0.55 : sway;
    quad(mat, P(-1,-1), P(1,-1), P(1,1), P(-1,1), col, [0,1,1,0],
      { n:[0,1,0], sway:[sw*0.25, sw*0.25, sw, sw] });
  }
  /* cluster of leaf cards forming a bush / canopy puff with a dark core */
  function leafCluster(mat, cx, cy, cz, r, col, n, flat) {
    n = n || 9;
    const dark = shadeCol(col, 0.42);
    leafCard(mat, cx, cy, cz, r*1.7, r*1.5*(flat||1), rnd()*3.14, 0.15, dark, 0.3);
    leafCard(mat, cx, cy, cz, r*1.7, r*1.5*(flat||1), rnd()*3.14+1.57, 0.15, dark, 0.3);
    for (let i = 0; i < n; i++) {
      const a = rnd() * 6.29, rr = Math.sqrt(rnd()) * r * 0.72;
      const ox = Math.cos(a) * rr, oz = Math.sin(a) * rr;
      const oy = (rnd() - 0.32) * r * 0.85 * (flat || 1);
      const size = r * (0.6 + rnd() * 0.42);
      const tintF = 0.78 + rnd() * 0.5;
      leafCard(mat, cx+ox, cy+oy, cz+oz, size*1.25, size*(flat||1),
        rnd()*3.14, (rnd()-0.5)*0.9, shadeCol(col, tintF), 0.45+rnd()*0.4);
    }
    /* sunlit top cards */
    for (let i = 0; i < 3; i++) {
      const a = rnd() * 6.29, rr = rnd() * r * 0.5;
      leafCard(mat, cx+Math.cos(a)*rr, cy+r*0.52*(flat||1), cz+Math.sin(a)*rr,
        r*1.35, r*1.1, rnd()*3.14, 1.05+rnd()*0.4, shadeCol(col, 1.22), 0.7);
    }
  }
  function bushAt(x, base, y, s, desert) {
    const mat = desert ? "scrub" : "foliage";
    const col = desert ? [0.94,0.9,0.74,1] : [0.8,0.92,0.72,1];
    for (let i = 0; i < 3; i++) {
      const a = i / 3 * 6.29 + hash(x, i) * 2;
      tfPush([x, base, y], [Math.cos(a), 0.9, Math.sin(a)], [0,1,0], [-Math.sin(a), 0, Math.cos(a)]);
      cyl("bark", 4.5*s, 0, 0, 1.1*s, 0.6*s, 11*s, 5, [0.8,0.74,0.66,1], 12, false);
      tfPop();
    }
    leafCluster(mat, x, base + 10*s, y, 12.5*s, col, desert ? 14 : 16, 0.82);
    disc("soft", x, base + 0.6, y, 15*s, [0,0,0,0.3], 14);
  }
  function grassTuft(x, base, y, s, col, mat) {
    mat = mat || "grassCard";
    const a0 = hash(x*0.37, y*0.41) * 3.14;
    for (let i = 0; i < 3; i++) {
      const a = a0 + i * 1.05;
      const w = 13.5*s, h = 10.5*s;
      const ca = Math.cos(a), sa = Math.sin(a);
      quad(mat,
        [x-ca*w/2, base, y-sa*w/2], [x+ca*w/2, base, y+sa*w/2],
        [x+ca*w/2, base+h, y+sa*w/2], [x-ca*w/2, base+h, y-sa*w/2],
        col, [0,1,1,0], { n:[0,1,0], sway:[0.05,0.05,1,1] });
    }
  }
  /* layered strata mesa / hill: jittered lathe rings, flat top, scree skirt */
  function mesa(x, y, r, h, col, mat, topMat) {
    const seg = 13;
    const levels = [[0,1.38],[0.14,1.08],[0.34,0.96],[0.55,0.86],[0.76,0.76],[0.92,0.68],[1,0.64]];
    const seedM = hash(x, y) * 40;
    const pt = (li, i) => {
      const a = i / seg * Math.PI * 2;
      const jr = 1 + (hash(seedM + i*3.1, li*7.7) - 0.5) * 0.34;
      const rr = r * levels[li][1] * jr;
      return [x + Math.cos(a)*rr, levels[li][0]*h - 24, y + Math.sin(a)*rr*0.82];
    };
    for (let li = 0; li < levels.length - 1; li++)
      for (let i = 0; i < seg; i++) {
        const j = (i + 1) % seg;
        const shade = 0.82 + hash(i*1.7, li*3.3 + seedM) * 0.36;
        quad(mat, pt(li,j), pt(li,i), pt(li+1,i), pt(li+1,j),
          shadeCol(col, shade), [i/seg*6, levels[li][0]*3.2, (i+1)/seg*6, levels[li+1][0]*3.2]);
      }
    const topY = h - 24;
    for (let i = 0; i < seg; i++) {
      const j = (i + 1) % seg;
      tri(topMat || mat, [x, topY + 2, y], pt(levels.length-1, j), pt(levels.length-1, i),
        shadeCol(col, 1.06), [[0.5,0.5],[0.5+Math.cos(j/seg*6.29)/2,0.5+Math.sin(j/seg*6.29)/2],
                              [0.5+Math.cos(i/seg*6.29)/2,0.5+Math.sin(i/seg*6.29)/2]]);
    }
  }
  /* craggy rock formation: displaced faceted mass + satellites + ledges */
  function rockForm(cx, base, cy, rx, ry, rz, col) {
    sphere("rock", cx, base + ry*0.52, cy, rx, ry, rz, 11, 7, col, 0.46, 64);
    sphere("rock", cx-rx*0.52, base + ry*0.3, cy+rz*0.3, rx*0.55, ry*0.62, rz*0.55, 9, 6,
      shadeCol(col, 0.92), 0.5, 52);
    sphere("rock", cx+rx*0.55, base + ry*0.24, cy-rz*0.28, rx*0.48, ry*0.5, rz*0.5, 9, 6,
      shadeCol(col, 1.08), 0.5, 52);
    for (let i = 0; i < 3; i++) {
      const a = hash(cx, i*3.7) * 6.29;
      sphere("rock", cx+Math.cos(a)*rx*1.02, base+3.5, cy+Math.sin(a)*rz*1.02,
        6+hash(i, cy)*8, 4.5, 5.5, 7, 4, shadeCol(col, 0.88), 0.55, 36);
    }
  }

  /* ---------- materials ---------- */
  function initGL() {
    if (ok || failed) return ok;
    try {
      gl = glCanvas.getContext("webgl2", { antialias:true, alpha:false, powerPreference:"high-performance" })
        || glCanvas.getContext("webgl", { antialias:true, alpha:false });
      if (!gl) throw new Error("no webgl");
      const T = buildTextures();
      const def = (name, tex, o) => { M[name] = Object.assign(
        { tex: tex.map, norm: tex.norm, alphaTest:0, transparent:false, additive:false,
          unlit:0, spec:0.05, rough:0.88, bump:0.55, leaf:0, sway:0, skyMode:0,
          emissive:0, fogScale:1, water:0, cast:true, depthWrite:true }, o || {}); };
      def("grass", T.grass, { bump:0.5, rough:0.96 });
      def("sand", T.sand, { bump:0.62, rough:0.94 });
      def("dirt", T.dirt, { bump:0.58, rough:0.96 });
      def("road", T.road, { bump:0.5, rough:0.82 });
      def("sandstone", T.sandstone, { bump:0.75, rough:0.9 });
      def("sandstonePlain", T.sandstonePlain, { bump:0.75, rough:0.9 });
      def("brick", T.brick, { bump:0.8, rough:0.9 });
      def("stone", T.stone, { bump:0.75, rough:0.9 });
      def("concrete", T.concrete, { bump:0.55, rough:0.85 });
      def("rock", T.rock, { bump:0.9, rough:0.95 });
      def("metal", T.metal, { bump:0.6, rough:0.46, spec:0.55 });
      def("rust", T.rust, { bump:0.8, rough:0.82, spec:0.22 });
      def("roof", T.roof, { bump:0.85, rough:0.88 });
      def("wood", T.wood, { bump:0.6, rough:0.9 });
      def("bark", T.bark, { bump:0.85, rough:0.97 });
      def("palmTrunk", T.palmTrunk, { bump:0.8, rough:0.95 });
      def("hay", T.hay, { bump:0.5, rough:0.96 });
      def("camo", T.camo, { bump:0.45, rough:0.52, spec:0.4 });
      def("camoDesert", T.camoDesert, { bump:0.45, rough:0.52, spec:0.4 });
      def("track", T.track, { bump:0.9, rough:0.58, spec:0.35 });
      def("foliage", T.foliage, { alphaTest:0.34, cast:false, leaf:1, sway:0.8, bump:0, rough:1 });
      def("scrub", T.scrub, { alphaTest:0.34, cast:false, leaf:1, sway:0.55, bump:0, rough:1 });
      def("grassCard", T.grassCard, { alphaTest:0.3, cast:false, leaf:1, sway:1.5, bump:0, rough:1 });
      def("frond", T.frond, { alphaTest:0.3, cast:false, leaf:1, sway:1.15, bump:0, rough:1 });
      def("plain", T.white, { bump:0, rough:0.72, spec:0.12 });
      def("dark", T.white, { bump:0, rough:0.48, spec:0.45 });
      def("water", T.water, { transparent:true, spec:1, rough:0.08, water:1, cast:false,
        depthWrite:false, bump:0.3 });
      def("soft", T.soft, { transparent:true, unlit:1, cast:false, depthWrite:false, bump:0 });
      def("smoke", T.smoke, { transparent:true, unlit:1, cast:false, depthWrite:false, bump:0 });
      def("flash", T.flash, { transparent:true, additive:true, unlit:1, emissive:0.9, cast:false, depthWrite:false, bump:0 });
      def("glow", T.soft, { transparent:true, additive:true, unlit:1, emissive:0.7, cast:false, depthWrite:false, bump:0 });
      def("sky", T.white, { unlit:1, fogScale:0, cast:false, depthWrite:false, bump:0, skyMode:1 });
      def("outline", T.white, { unlit:1, emissive:0.55, cast:false, bump:0 });
      depthProg = program(DEPTH_VS, DEPTH_FS);
      dUni = { mvp: gl.getUniformLocation(depthProg, "uMVP") };
      ok = true;
    } catch (e) {
      failed = true; ok = false;
      if (window.console) console.warn("WebGL renderer unavailable, using 2D fallback:", e && e.message);
    }
    return ok;
  }
  function ensureProgram(shadowSizeWanted) {
    if (prog && shadowSize === shadowSizeWanted) return;
    shadowSize = shadowSizeWanted;
    const fs = FS.replace("${SHADOW_TEXEL}", (shadowSize > 0 ? shadowSize : 1024) + ".0");
    prog = program(VS, fs);
    uni = {};
    for (const n of ["uMVP","uLightMVP","uTex","uNorm","uShadow","uCam","uSunDir","uSunCol","uSkyCol",
      "uGroundCol","uFogCol","uFogNear","uFogFar","uAlphaTest","uUnlit","uSpec","uEmissive",
      "uFogScale","uShadowOn","uTime","uWater","uRes","uGrade","uBump","uRough","uLeaf",
      "uSkyMode","uLinearOut","uCloudAmt","uFlash","uFlashPos","uSway"])
      uni[n] = gl.getUniformLocation(prog, n);
    if (!postProg) {
      postProg = program(POST_VS, POST_FS);
      postUni = {};
      for (const n of ["uTex","uRes","uTime","uGrade","uHeat","uExposure"])
        postUni[n] = gl.getUniformLocation(postProg, n);
      postBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, postBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 1,-1, -1,1, 1,1]), gl.STATIC_DRAW);
    }
    if (shadowFBO) { gl.deleteFramebuffer(shadowFBO); gl.deleteTexture(shadowTex); shadowFBO = null; }
    if (shadowSize > 0) {
      shadowTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, shadowTex);
      const isGL2 = gl.getParameter(gl.VERSION).indexOf("WebGL 2") === 0;
      gl.texImage2D(gl.TEXTURE_2D, 0, isGL2 ? gl.DEPTH_COMPONENT24 : gl.DEPTH_COMPONENT,
        shadowSize, shadowSize, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      shadowFBO = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFBO);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shadowTex, 0);
      const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      if (status !== gl.FRAMEBUFFER_COMPLETE) { shadowFBO = null; shadowSize = 0; }
    }
  }

  /* ---------- static scene ---------- */
  const W1 = [1,1,1,1];
  function terrainHeight(x, y, desert) {
    let h = elevationAt(x, y);
    /* gentle undulation away from the playable core */
    const edge = Math.max(0, (Math.abs(x-1200)-1250)/500, (Math.abs(y-800)-850)/500);
    h += edge*edge*130 + Math.sin(x*0.004)*Math.cos(y*0.005)*3;
    if (!desert && y < 340) h = Math.min(h, (y-188)*0.06 - 3); /* beach into the sea */
    if (desert) h += Math.sin(x*0.0035+1.7)*Math.cos(y*0.0042)*2.2;
    return h;
  }
  function buildStatic() {
    const desert = CURMAP.id === "desert";
    /* props/tuft density captured at build time; Auto quality flips
       during a match must not trigger a full static rebuild hitch */
    const SQ = settings.quality === "low" ? 0 : settings.quality === "high" ? 2 : Q.level;
    seed = desert ? 19910117 : 19440606;
    SET = { _dyn:false };
    TF = { o:[0,0,0], x:[1,0,0], y:[0,1,0], z:[0,0,1] };
    /* smooth value-noise for large-scale terrain tint (no square patchwork) */
    const vnoise2 = (x, y, scale) => {
      const gx = x / scale, gy = y / scale;
      const ix = Math.floor(gx), iy = Math.floor(gy);
      let fx = gx - ix, fy = gy - iy;
      fx = fx*fx*(3-2*fx); fy = fy*fy*(3-2*fy);
      const a = hash(ix, iy), b = hash(ix+1, iy), c = hash(ix, iy+1), d = hash(ix+1, iy+1);
      return (a*(1-fx)+b*fx)*(1-fy) + (c*(1-fx)+d*fx)*fy;
    };
    /* terrain grid, denser in the playable core */
    const GX0=-900, GX1=3300, GY0=-800, GY1=2400, NX=84, NY=62;
    const groundMat = desert ? "sand" : "grass";
    const bd = B(groundMat);
    const heights = [];
    for (let j=0;j<=NY;j++){ heights.push([]);
      for (let i=0;i<=NX;i++){
        const x=GX0+(GX1-GX0)*i/NX, y=GY0+(GY1-GY0)*j/NY;
        heights[j].push(terrainHeight(x,y,desert));
      } }
    for (let j=0;j<NY;j++) for (let i=0;i<NX;i++){
      const x0=GX0+(GX1-GX0)*i/NX, x1=GX0+(GX1-GX0)*(i+1)/NX;
      const y0=GY0+(GY1-GY0)*j/NY, y1=GY0+(GY1-GY0)*(j+1)/NY;
      const cell = (x,y,h) => {
        const n1 = vnoise2(x, y, 430), n2 = vnoise2(x+900, y+400, 150);
        const e=26;
        const hx=terrainHeight(x+e,y,desert)-terrainHeight(x-e,y,desert);
        const hy=terrainHeight(x,y+e,desert)-terrainHeight(x,y-e,desert);
        const slope = clamp(Math.hypot(hx,hy)/(2*e)*2.4, 0, 1);
        let c;
        if (desert){
          c=[0.92+n1*0.16+n2*0.05, 0.88+n1*0.13+n2*0.04, 0.8+n1*0.1, 1];
          if (y<640&&x>650&&x<1750) c=[0.86,0.77,0.66,1];       /* canyon floor */
          if (h>34) c=[0.82,0.71,0.58,1];
          c=[c[0]*(1-slope*0.24), c[1]*(1-slope*0.27), c[2]*(1-slope*0.22), 1];
        } else {
          c=[0.94+n1*0.2+n2*0.05, 0.92+n1*0.16+n2*0.04, 0.78+n1*0.13, 1];
          const fld=hash(Math.floor(x/540), Math.floor(y/400));
          if (fld<0.3) c=[c[0]*1.14, c[1]*1.06, c[2]*0.8, 1];        /* dry straw field */
          else if (fld<0.52) c=[c[0]*0.94, c[1]*0.82, c[2]*0.68, 1]; /* ploughed earth */
          if (y<345){ const t=clamp((345-y)/90,0,1);
            c=[c[0]+(1.24-c[0])*t, c[1]+(1.12-c[1])*t, c[2]+(0.92-c[2])*t, 1]; } /* beach */
          if (h>34) c=[0.86,0.86,0.74,1];
          c=[c[0]*(1-slope*0.2), c[1]*(1-slope*0.18), c[2]*(1-slope*0.12), 1];
        }
        const nrm=vnorm([-hx/(2*e),1,-hy/(2*e)]);
        bd.vert(x,h,y,nrm[0],nrm[1],nrm[2],x/68,-y/68,c,[1,0,0],0);
      };
      cell(x0,y1,heights[j+1][i]); cell(x1,y1,heights[j+1][i+1]); cell(x1,y0,heights[j][i+1]);
      cell(x0,y1,heights[j+1][i]); cell(x1,y0,heights[j][i+1]); cell(x0,y0,heights[j][i]);
    }
    /* roads: dirt shoulder ribbon under a slab road ribbon */
    const roadSegs = [];
    for (const road of ROADS) {
      let dist = 0;
      for (let i=0;i<road.pts.length-1;i++){
        const [ax,ay]=road.pts[i], [bx,by]=road.pts[i+1];
        roadSegs.push([ax,ay,bx,by,road.w]);
        const len=Math.hypot(bx-ax,by-ay), steps=Math.max(1,Math.round(len/40));
        const px=-(by-ay)/(len||1), py=(bx-ax)/(len||1);
        for (let sIdx=0;sIdx<steps;sIdx++){
          const t0=sIdx/steps, t1=(sIdx+1)/steps;
          for (const [mat,halfW,lift,col] of [["dirt",road.w*0.68,0.32,
                desert?[0.98,0.9,0.76,1]:[0.82,0.78,0.66,1]],
               ["road",road.w/2,0.62,[1,1,1,1]]]) {
            const seg=(t,side)=>{
              const x=ax+(bx-ax)*t+px*side*halfW, y=ay+(by-ay)*t+py*side*halfW;
              return [x, terrainHeight(x,y,desert)+lift, y];
            };
            const u0=(dist+len*t0)/76, u1=(dist+len*t1)/76;
            const A=seg(t0,-1), Bp=seg(t0,1), C=seg(t1,1), D=seg(t1,-1);
            const rbd=B(mat);
            const rv=(P,u,v)=>rbd.vert(P[0],P[1],P[2],0,1,0,u,v,col,[px,0,py],0);
            rv(A,u0,1); rv(Bp,u0,0); rv(C,u1,0);
            rv(A,u0,1); rv(C,u1,0); rv(D,u1,1);
          }
        }
        dist += len;
      }
    }
    const roadDist = (x, y) => {
      let best = 1e9;
      for (const [ax,ay,bx,by,w] of roadSegs) {
        const dx=bx-ax, dy=by-ay, L2=dx*dx+dy*dy||1;
        const t=clamp(((x-ax)*dx+(y-ay)*dy)/L2,0,1);
        const d=Math.hypot(x-(ax+dx*t), y-(ay+dy*t)) - w/2;
        if (d<best) best=d;
      }
      return best;
    };
    /* central death crater: collapsed pit, steep rocky walls, dark floor.
       Dedicated ring mesh (terrain grid alone is too coarse) sitting just
       above the elevation profile so shading/collision agree. */
    {
      const seg = 64;
      const rings = [52, 88, 118, 142, 160, 175, 198, 232];
      const baseCol = desert ? [0.8, 0.68, 0.52] : [0.64, 0.59, 0.5];
      const ptAt = (ringIdx, i) => {
        const a = i / seg * Math.PI * 2;
        let r = rings[ringIdx];
        if (ringIdx >= 4 && ringIdx <= 6) r += (hash(i * 3.1, ringIdx * 7.3) - 0.5) * 15;
        else if (ringIdx > 0) r += (hash(i * 2.3, ringIdx * 5.1) - 0.5) * 7;
        const x = CRATER.x + Math.cos(a) * r, y = CRATER.y + Math.sin(a) * r;
        let h = terrainHeight(x, y, desert) + 0.85;
        if (ringIdx >= 3 && ringIdx <= 6) h += (hash(i * 4.7, ringIdx * 3.9) - 0.5) * 4.4;
        return [x, h, y];
      };
      const shadeFor = (h, i, ringIdx) => {
        const depthF = clamp((h + CRATER.depth) / (CRATER.depth + 9), 0.3, 1.05);
        const v = (0.4 + 0.62 * depthF) * (0.86 + hash(i * 1.9, ringIdx * 6.1) * 0.28);
        return [baseCol[0] * v, baseCol[1] * v, baseCol[2] * v, 1];
      };
      const centreH = terrainHeight(CRATER.x, CRATER.y, desert) + 0.85;
      for (let i = 0; i < seg; i++) {
        const j = (i + 1) % seg;
        tri("dirt", [CRATER.x, centreH, CRATER.y], ptAt(0, j), ptAt(0, i),
          shadeFor(centreH, i, 0), [[0.5,0.5],[0.5+Math.cos(j/seg*6.29)/2,0.5+Math.sin(j/seg*6.29)/2],
          [0.5+Math.cos(i/seg*6.29)/2,0.5+Math.sin(i/seg*6.29)/2]]);
      }
      for (let ri = 0; ri < rings.length - 1; ri++) {
        for (let i = 0; i < seg; i++) {
          const j = (i + 1) % seg;
          const mat = ri < 5 && hash(i * 2.7, ri * 4.3) > 0.42 ? "rock" : "dirt";
          const a = ptAt(ri, i), b = ptAt(ri, j), c = ptAt(ri + 1, j), d = ptAt(ri + 1, i);
          quad(mat, a, b, c, d, shadeFor((a[1] + d[1]) / 2, i, ri),
            [i / seg * 14, ri * 0.9, (i + 1) / seg * 14, (ri + 1) * 0.9]);
        }
      }
      disc("soft", CRATER.x, centreH + 1.1, CRATER.y, 118, [0.05, 0.04, 0.03, 0.52], 36);
      /* broken rocks + debris slabs on rim and inner slope (large, sparse) */
      const rockCol = desert ? [0.72, 0.6, 0.46, 1] : [0.58, 0.57, 0.53, 1];
      for (let i = 0; i < 16; i++) {
        const a = i / 16 * Math.PI * 2 + hash(i, 21) * 0.3;
        const r = CRATER.r + 2 + hash(i, 23) * 34;
        const x = CRATER.x + Math.cos(a) * r, y = CRATER.y + Math.sin(a) * r;
        const sz = 13 + hash(i, 27) * 17;
        rockForm(x, terrainHeight(x, y, desert) - 3, y, sz, sz * 0.55, sz * 0.8,
          shadeCol(rockCol, 0.85 + hash(i, 29) * 0.3));
      }
      for (let i = 0; i < 9; i++) {
        const a = i / 9 * Math.PI * 2 + 0.35 + hash(i, 31) * 0.4;
        const r = 104 + hash(i, 33) * 44;
        const x = CRATER.x + Math.cos(a) * r, y = CRATER.y + Math.sin(a) * r;
        const sz = 10 + hash(i, 37) * 13;
        rockForm(x, terrainHeight(x, y, desert) - 2, y, sz, sz * 0.6, sz * 0.85,
          shadeCol(rockCol, 0.55 + hash(i, 39) * 0.25));
      }
      for (let i = 0; i < 8; i++) { /* tilted concrete/rock slabs at the rim */
        const a = i / 8 * Math.PI * 2 + 0.22;
        const r = CRATER.r + 14 + hash(i, 41) * 22;
        const x = CRATER.x + Math.cos(a) * r, y = CRATER.y + Math.sin(a) * r;
        tfPush([x, terrainHeight(x, y, desert) + 3, y],
          [Math.cos(a), 0.35, Math.sin(a)], [0, 1, 0], [-Math.sin(a), 0, Math.cos(a)]);
        box(desert ? "sandstonePlain" : "concrete", 0, 0, 0,
          30 + hash(i, 43) * 16, 5, 16 + hash(i, 47) * 8,
          shadeCol(rockCol, 1.02), 34);
        tfPop();
      }
    }
    /* water: sea (Normandy) / oases (Desert) with foam shore + reeds */
    if (!desert) {
      quad("water",[-900,0.4,196],[3300,0.4,196],[3300,0.4,-800],[-900,0.4,-800],
        [0.92,1,1,0.9],[0,0,30,7]);
      for (let i=0;i<46;i++){ /* surf foam scallops along the shoreline */
        const x=-700+i*88+hash(i,3)*40;
        disc("soft",x,0.85,205+hash(i,7)*26,34+hash(i,5)*30,[1,1,1,0.34],12);
      }
    } else {
      for (const pond of [[150,1180,86,54]]) {
        disc("dirt", pond[0], 0.55, pond[1], pond[2]*1.16, [0.72,0.62,0.48,1], 26);
        disc("water", pond[0], 1.15, pond[1], pond[2], [0.92,1,1,0.92], 28);
        ringFlat("soft", pond[0], 1.45, pond[1], pond[2]*0.9, pond[2]*1.0, [1,1,1,0.4], 30);
        for (let i=0;i<10;i++){ /* a few rocks on the shore, nothing else */
          const a=rnd()*6.29, rx=pond[0]+Math.cos(a)*pond[2]*1.05, ry=pond[1]+Math.sin(a)*pond[2]*0.72;
          sphere("rock", rx, terrainHeight(rx,ry,desert)+2, ry, 6+rnd()*6, 3.6, 5, 7, 4,
            [0.84,0.76,0.64,1], 0.5, 32);
        }
      }
    }
    /* sky dome (shader gradient + sun disc + fbm clouds) */
    sphere("sky", 1200, 0, 800, 4600, 2500, 4600, 24, 10, [1,1,1,1], 0, 4000);
    {
      const sb = B("sky"), d = sb.data;
      for (let i=0;i<d.length;i+=STRIDE*3){
        for (let k=0;k<STRIDE;k++){ const tmp=d[i+STRIDE+k]; d[i+STRIDE+k]=d[i+STRIDE*2+k]; d[i+STRIDE*2+k]=tmp; }
      }
    }
    /* distant layered mesas / hills ringing the battlefield */
    const mtnCol = desert ? [0.86,0.74,0.6,1] : [0.58,0.62,0.54,1];
    for (let i=0;i<30;i++){
      const a=i/30*Math.PI*2 + hash(i,7)*0.14;
      const dist=2500+hash(i,3)*750;
      const x=1200+Math.cos(a)*dist, y=800+Math.sin(a)*dist*0.72;
      if (!desert && y<60) continue; /* sea horizon stays open */
      const h=desert?300+hash(i,11)*520:170+hash(i,11)*200, r=430+hash(i,5)*420;
      mesa(x, y, r, h, shadeCol(mtnCol, 0.9+hash(i,13)*0.25),
        desert ? "rock" : "rock", desert ? "sand" : "dirt");
    }
    /* obstacles */
    OBSTACLES.forEach((o, oi) => {
      if (G.destroyedObstacles.has(oi)) { buildRubble(o, desert); return; }
      buildObstacle(o, oi, desert);
    });
    /* trees / palms */
    TREES.forEach((t, ti) => { if (!G.destroyedTrees.has(ti)) buildTree(t, desert); });
    /* ground detail only: stones, rubble, craters, ruts (merged,
       quality-gated, non-blocking, lanes/routes kept clear) */
    for (const prop of propsForQuality(CURMAP, SQ)) buildProp(prop, desert);
    /* upload */
    for (const m of staticMeshes) gl.deleteBuffer(m.buf);
    staticMeshes = [];
    for (const name of Object.keys(SET)) {
      if (name === "_dyn") continue;
      const b = SET[name];
      if (!b.count()) continue;
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(b.data), gl.STATIC_DRAW);
      staticMeshes.push({ mat:name, buf, count:b.count() });
    }
    SET = null;
  }
  function buildProp(pr, desert) {
    const s = pr.s, base = terrainHeight(pr.x, pr.y, desert);
    const v = pr.v;
    tfPush([pr.x, base, pr.y],
      [Math.cos(pr.ang), 0, Math.sin(pr.ang)], [0, 1, 0], [-Math.sin(pr.ang), 0, Math.cos(pr.ang)]);
    const stoneC = desert ? [0.82, 0.72, 0.58, 1] : [0.68, 0.68, 0.64, 1];
    switch (pr.type) {
      case "pebble":
        sphere("rock", 0, 1.6 * s, 0, 5 * s, 3 * s, 4 * s, 6, 3, stoneC, 0.45, 30);
        sphere("rock", 6 * s, 1.2 * s, 3 * s, 3.4 * s, 2.2 * s, 3 * s, 6, 3, stoneC, 0.45, 26);
        sphere("rock", -5 * s, 1 * s, -3 * s, 2.8 * s, 1.8 * s, 2.4 * s, 6, 3, stoneC, 0.45, 24);
        break;
      case "grass": case "drygrass": case "flower": {
        const col = desert ? [1.0, 0.92, 0.66, 1] : [0.82, 0.98, 0.66, 1];
        tfPop(); /* grassTuft works in world space */
        grassTuft(pr.x, base, pr.y, 1.05 * s, shadeCol(col, 0.85 + v * 0.3));
        grassTuft(pr.x + 7*s, base, pr.y + 4*s, 0.8 * s, shadeCol(col, 0.75 + v * 0.3));
        if (pr.type === "flower") {
          const fc = v < 0.4 ? [0.98, 0.86, 0.42, 1] : v < 0.75 ? [0.94, 0.55, 0.6, 1] : [0.96, 0.95, 0.9, 1];
          for (let i = 0; i < 5; i++) {
            const fx = pr.x + (hash(pr.x, i) - 0.5) * 15 * s;
            const fy = pr.y + (hash(i, pr.x) - 0.5) * 15 * s;
            const fh = base + (9 + hash(i, pr.y) * 4) * s;
            cyl("grassCard", fx, base + 4.5*s, fy, 0.5, 0.5, 9*s, 4, [0.5,0.66,0.36,1], 8, false);
            sphere("plain", fx, fh, fy, 1.9*s, 1.5*s, 1.9*s, 6, 3, fc, 0, 10);
          }
        }
        tfPush([pr.x, base, pr.y],
          [Math.cos(pr.ang), 0, Math.sin(pr.ang)], [0, 1, 0], [-Math.sin(pr.ang), 0, Math.cos(pr.ang)]);
        break;
      }
      case "shrub": case "dryshrub": {
        tfPop();
        bushAt(pr.x, base, pr.y, 1.15 * s, desert);
        tfPush([pr.x, base, pr.y],
          [Math.cos(pr.ang), 0, Math.sin(pr.ang)], [0, 1, 0], [-Math.sin(pr.ang), 0, Math.cos(pr.ang)]);
        break;
      }
      case "crate":
        box("wood", 0, 6.5 * s, 0, 13 * s, 13 * s, 13 * s, [0.92, 0.86, 0.76, 1], 24);
        box("wood", 0, 13.8 * s, 0, 14 * s, 2 * s, 14 * s, [0.84, 0.78, 0.68, 1], 24);
        box("plain", 0, 8 * s, 6.8 * s, 9 * s, 3.4 * s, 0.7, [0.62, 0.58, 0.5, 1], 16);
        if (v > 0.55) box("wood", 11 * s, 4.5 * s, 5 * s, 9 * s, 9 * s, 9 * s, [0.88, 0.82, 0.72, 1], 22);
        break;
      case "barrel": { /* plain supply barrel — muted, no warning band (not explosive) */
        const col = v < 0.5 ? [0.52, 0.58, 0.52, 1] : [0.58, 0.6, 0.62, 1];
        cyl("metal", 0, 9 * s, 0, 6.4 * s, 6.4 * s, 18 * s, 9, col, 24);
        cyl("dark", 0, 18.4 * s, 0, 5.6 * s, 5.6 * s, 1.4 * s, 9, [0.4, 0.42, 0.4, 1], 18);
        cyl("metal", 0, 5 * s, 0, 6.7 * s, 6.7 * s, 1.8 * s, 9, col, 20, false);
        break;
      }
      case "sandpile":
        for (let i = 0; i < 5; i++)
          sphere("dirt", ((i % 3) - 1) * 7 * s, 3.4 * s + (i > 2 ? 3.6 * s : 0), (i > 2 ? 0 : 2) * s,
            7.5 * s, 3.6 * s, 5.4 * s, 6, 3, [0.95, 0.89, 0.75, 1], 0.12, 24);
        break;
      case "sign":
        cyl("wood", 0, 11 * s, 0, 1.5 * s, 1.2 * s, 22 * s, 6, [0.8, 0.74, 0.66, 1], 16, false);
        box("plain", 0, 19 * s, 0, 17 * s, 8 * s, 1.2, [0.9, 0.87, 0.78, 1], 18);
        box("plain", 0, 19 * s, 0.8, 13 * s, 2.2 * s, 0.6, [0.35, 0.36, 0.34, 1], 14);
        break;
      case "fence":
        for (const fx of [-15, 0, 15]) box("wood", fx * s, 8 * s, 0, 3.4 * s, 16 * s, 3.4 * s, [0.88, 0.83, 0.76, 1], 20);
        box("wood", 0, 13 * s, 0, 34 * s, 2.6 * s, 1.8 * s, [0.9, 0.85, 0.78, 1], 30);
        box("wood", 0, 6.5 * s, 0, 34 * s, 2.6 * s, 1.8 * s, [0.85, 0.8, 0.74, 1], 30);
        break;
      case "rubble":
        for (let i = 0; i < 4; i++)
          sphere("concrete", (hash(pr.x, i) - 0.5) * 17 * s, 2.6 * s, (hash(i, pr.y) - 0.5) * 15 * s,
            (4.5 + hash(i, 3) * 4) * s, 3.2 * s, 4 * s, 6, 3, [0.66, 0.64, 0.6, 1], 0.5, 28);
        tfLocal([3 * s, 4 * s, -2 * s], ...rotZ(0.22));
        box("concrete", 0, 0, 0, 15 * s, 3 * s, 9 * s, [0.7, 0.68, 0.64, 1], 28);
        tfPop();
        break;
      case "crater":
        disc("dirt", 0, 0.5, 0, 15 * s, [0.52, 0.46, 0.38, 1], 14);
        ringFlat("dirt", 0, 0.9, 0, 13 * s, 19 * s, [0.68, 0.6, 0.5, 1], 14);
        sphere("dirt", 13 * s, 1.6 * s, 6 * s, 5 * s, 2.6 * s, 4 * s, 6, 3, [0.72, 0.64, 0.52, 1], 0.4, 24);
        break;
      case "debris":
        for (let i = 0; i < 3; i++) {
          tfLocal([(hash(pr.x, i) - 0.5) * 14 * s, 1.6 * s, (hash(i, pr.y) - 0.5) * 12 * s],
            ...rotY(hash(i, pr.x) * 3));
          box(i ? "wood" : "metal", 0, 0, 0, (8 + hash(i, 5) * 7) * s, 2.6 * s, 3.4 * s,
            [0.72, 0.68, 0.62, 1], 20);
          tfPop();
        }
        break;
      case "bottles":
        for (let i = 0; i < 4; i++) {
          const bx = (hash(pr.x, i) - 0.5) * 11 * s, bz = (hash(i, pr.y) - 0.5) * 10 * s;
          cyl("plain", bx, 3.2 * s, bz, 1.5 * s, 1.1 * s, 6.4 * s, 6,
            i % 2 ? [0.42, 0.58, 0.4, 1] : [0.55, 0.44, 0.3, 1], 10);
        }
        cyl("metal", 6 * s, 2.4 * s, 4 * s, 2.2 * s, 2.2 * s, 4.8 * s, 7, [0.78, 0.8, 0.82, 1], 12);
        break;
      case "log":
        tfLocal([0, 4.6 * s, 0], ...rotZ(Math.PI / 2));
        cyl("wood", 0, 0, 0, 4.6 * s, 4 * s, 30 * s, 8, [0.8, 0.74, 0.66, 1], 26);
        tfPop();
        cyl("wood", 13 * s, 3.4 * s, 8 * s, 5 * s, 5.4 * s, 6.8 * s, 8, [0.86, 0.8, 0.7, 1], 22);
        break;
      case "pot":
        cyl("sandstonePlain", 0, 5 * s, 0, 4.2 * s, 6 * s, 10 * s, 9, [0.94, 0.82, 0.68, 1], 22);
        cyl("sandstonePlain", 0, 10.6 * s, 0, 6.6 * s, 6.6 * s, 1.8 * s, 9, [0.9, 0.78, 0.64, 1], 20, false);
        if (v > 0.5) cyl("sandstonePlain", 10 * s, 3.6 * s, 4 * s, 3.2 * s, 4.6 * s, 7.2 * s, 8, [0.92, 0.8, 0.66, 1], 20);
        break;
      case "tyre":
        cyl("dark", 0, 3.4 * s, 0, 7.4 * s, 7.4 * s, 6.8 * s, 11, [0.24, 0.24, 0.25, 1], 22);
        disc("plain", 0, 7 * s, 0, 4.4 * s, [0.42, 0.43, 0.44, 1], 11);
        break;
      case "pallet":
        for (let i = 0; i < 4; i++)
          box("wood", 0, 3.4 * s, (i - 1.5) * 5.2 * s, 20 * s, 1.8 * s, 4 * s, [0.9, 0.85, 0.76, 1], 26);
        for (const fx of [-8, 0, 8]) box("wood", fx * s, 1.4 * s, 0, 3.4 * s, 2.8 * s, 19 * s, [0.84, 0.79, 0.7, 1], 22);
        break;
      case "ruts": {
        const col = [0.12, 0.1, 0.08, 0.3];
        for (const sd of [-1, 1])
          quad("soft", [-24 * s, 0.45, sd * 13 * s - 2.8 * s], [24 * s, 0.45, sd * 13 * s - 2.8 * s],
            [24 * s, 0.45, sd * 13 * s + 2.8 * s], [-24 * s, 0.45, sd * 13 * s + 2.8 * s], col);
        break;
      }
      default:
        sphere("rock", 0, 2 * s, 0, 5 * s, 3 * s, 4 * s, 6, 3, stoneC, 0.45, 28);
    }
    tfPop();
  }
  function buildRubble(o, desert) {
    const cx=o.x+o.w/2, cy=o.y+o.h/2, base=terrainHeight(cx,cy,desert);
    box("concrete",cx,base+4,cy,Math.max(14,o.w-10),8,Math.max(14,o.h-10),[0.62,0.6,0.56,1],42);
    sphere("concrete",cx-o.w*0.2,base+5,cy,16,8,14,7,3,[0.55,0.53,0.5,1],0.5,40);
    sphere("rust",cx+o.w*0.22,base+4,cy+4,13,7,11,7,3,[0.7,0.62,0.55,1],0.5,40);
    tfPush([cx,base,cy],[0.8,0,0.6],[0,1,0],[-0.6,0,0.8]);
    box("wood",0,10,0,Math.min(70,o.w),4,5,[0.5,0.42,0.34,1],30);
    tfPop();
  }

  function roofPrism(cx, baseY, cz, w, d, h, mat, col, ridgeAlongX) {
    /* pitched roof with overhang */
    const hw=w/2+5, hd=d/2+5;
    if (ridgeAlongX) {
      quad(mat,[cx-hw,baseY,cz+hd],[cx+hw,baseY,cz+hd],[cx+hw-7,baseY+h,cz],[cx-hw+7,baseY+h,cz],col,[0,0,w/46,1.4]);
      quad(mat,[cx+hw,baseY,cz-hd],[cx-hw,baseY,cz-hd],[cx-hw+7,baseY+h,cz],[cx+hw-7,baseY+h,cz],col,[0,0,w/46,1.4]);
      tri("stone",[cx-hw+2,baseY,cz+hd-3],[cx-hw+2,baseY,cz-hd+3],[cx-hw+7,baseY+h,cz],[0.92,0.9,0.86,1]);
      tri("stone",[cx+hw-2,baseY,cz-hd+3],[cx+hw-2,baseY,cz+hd-3],[cx+hw-7,baseY+h,cz],[0.92,0.9,0.86,1]);
    } else {
      quad(mat,[cx+hw,baseY,cz-hd],[cx+hw,baseY,cz+hd],[cx,baseY+h,cz+hd-7],[cx,baseY+h,cz-hd+7],col,[0,0,d/46,1.4]);
      quad(mat,[cx-hw,baseY,cz+hd],[cx-hw,baseY,cz-hd],[cx,baseY+h,cz-hd+7],[cx,baseY+h,cz+hd-7],col,[0,0,d/46,1.4]);
      tri("stone",[cx+hw-3,baseY,cz-hd+2],[cx-hw+3,baseY,cz-hd+2],[cx,baseY+h,cz-hd+7],[0.92,0.9,0.86,1]);
      tri("stone",[cx-hw+3,baseY,cz+hd-2],[cx+hw-3,baseY,cz+hd-2],[cx,baseY+h,cz+hd-7],[0.92,0.9,0.86,1]);
    }
  }
  function buildObstacle(o, oi, desert) {
    const cx=o.x+o.w/2, cy=o.y+o.h/2;
    const base=terrainHeight(cx,cy,desert)-1.5;
    const H=OBSTACLE_HEIGHT[o.kind]||40;
    const vary=0.9+hash(oi*3.1,oi*7.7)*0.18;
    const C=(f)=>[f*vary,f*vary,f*vary,1];
    if (SOLID_KINDS.has(o.kind)) {
      /* contact AO: soft dark apron grounds the object on the terrain */
      const aw=o.w*0.64+7, ah=o.h*0.64+7, ay=base+2.1;
      quad("soft",[cx-aw,ay,cy-ah],[cx+aw,ay,cy-ah],[cx+aw,ay,cy+ah],[cx-aw,ay,cy+ah],
        [0,0,0,0.3],[0,0,1,1]);
    }
    switch (o.kind) {
      case "house": case "sandstone": {
        const mat=o.kind==="house"?(oi%2?"brick":"stone"):"sandstone";
        const hh=o.kind==="house"?56:52;
        box(mat,cx,base+hh/2,cy,o.w,hh,o.h,C(1),54);
        box("concrete",cx,base+3,cy,o.w+5,7,o.h+5,C(0.78),40);           /* plinth */
        box("concrete",cx,base+hh-1.5,cy,o.w+3.4,3.4,o.h+3.4,C(0.92),42); /* cornice */
        /* corner pilasters */
        for (const sx of [-1,1]) for (const sz of [-1,1])
          box(mat,cx+sx*(o.w/2-2.6),base+hh/2,cy+sz*(o.h/2-2.6),5.6,hh,5.6,C(1.06),40);
        if (o.kind==="house") {
          roofPrism(cx,base+hh+1,cy,o.w,o.h,30,"roof",C(1),o.w>=o.h);
          box("brick",cx+o.w*0.28,base+hh+25,cy,11,27,11,C(0.95),30);
          box("concrete",cx+o.w*0.28,base+hh+39.5,cy,14.5,3.2,14.5,C(0.85),24);
          cyl("dark",cx+o.w*0.28,base+hh+42,cy,3.4,3.4,3,8,[0.3,0.3,0.3,1],14);
          if (oi%2===0) { /* dormer */
            box(mat,cx-o.w*0.24,base+hh+13,cy+o.h*0.3,17,17,13,C(0.97),34);
            roofPrism(cx-o.w*0.24,base+hh+21.5,cy+o.h*0.3,17,13,8,"roof",C(0.96),true);
            box("dark",cx-o.w*0.24,base+hh+13,cy+o.h*0.3+6.8,9,11,1.4,[0.16,0.2,0.26,1],16);
          }
          /* balcony with railing on the south face */
          if (oi%3!==1) {
            box("concrete",cx+o.w*0.22,base+33,cy+o.h/2+5,30,2.6,10,C(0.9),30);
            for (let i=0;i<7;i++)
              box("dark",cx+o.w*0.22-13+i*4.4,base+38.5,cy+o.h/2+9.4,1.1,9,1.1,[0.3,0.32,0.3,1],10);
            box("dark",cx+o.w*0.22,base+43.2,cy+o.h/2+9.4,30,1.4,1.4,[0.3,0.32,0.3,1],16);
          }
        } else {
          /* flat roof: parapet, roof room, water tank, AC, antenna */
          box("sandstonePlain",cx,base+hh+3.4,cy,o.w+5,7,o.h+5,C(1.03),46);
          box("sandstonePlain",cx-o.w*0.24,base+hh+14,cy-o.h*0.18,o.w*0.42,15,o.h*0.44,C(0.97),40);
          box("sandstonePlain",cx-o.w*0.24,base+hh+22.6,cy-o.h*0.18,o.w*0.46,2.6,o.h*0.48,C(1.04),38);
          cyl("dark",cx+o.w*0.3,base+hh+13,cy-o.h*0.26,8.5,8.5,13,10,[0.42,0.44,0.46,1],26);
          cyl("dark",cx+o.w*0.3,base+hh+20.4,cy-o.h*0.26,9.2,9.2,2,10,[0.36,0.38,0.4,1],22);
          box("metal",cx+o.w*0.12,base+hh+10.5,cy+o.h*0.3,13,8,9,[0.86,0.87,0.85,1],24);
          cyl("dark",cx+o.w*0.12,base+hh+10.5,cy+o.h*0.3+4.8,3.2,3.2,1.2,9,[0.3,0.32,0.34,1],14);
          cyl("dark",cx-o.w*0.42,base+hh+22,cy+o.h*0.34,0.7,0.4,30,5,[0.3,0.3,0.32,1],10,false);
          box("dark",cx-o.w*0.42,base+hh+34,cy+o.h*0.34,13,1,1,[0.3,0.3,0.32,1],10);
          if (oi%3===0) { /* dome + minaret echoes the reference village */
            cyl("sandstonePlain",cx+o.w*0.18,base+hh+9,cy+o.h*0.08,18,18,7,12,C(1),40);
            sphere("sandstonePlain",cx+o.w*0.18,base+hh+11,cy+o.h*0.08,17.5,15.5,17.5,14,7,[0.62,0.72,0.66,1],0,44);
            cyl("dark",cx+o.w*0.18,base+hh+29,cy+o.h*0.08,0.8,0.3,7,5,[0.72,0.6,0.34,1],8,false);
            cyl("sandstonePlain",cx+o.w/2+9,base+44,cy-o.h/2+4,6,4.6,88,10,C(1),36);
            cyl("sandstonePlain",cx+o.w/2+9,base+72,cy-o.h/2+4,8.6,8.6,5,10,C(1.02),30);
            for (let i=0;i<6;i++){ const a=i/6*6.29;
              box("dark",cx+o.w/2+9+Math.cos(a)*7.6,base+79,cy-o.h/2+4+Math.sin(a)*7.6,1.6,9,1.6,C(0.8),10); }
            cyl("roof",cx+o.w/2+9,base+90,cy-o.h/2+4,7.4,0.6,14,10,[0.55,0.64,0.58,1],30);
          }
        }
        /* door with frame, step, awning, wall lamp, sign board */
        box("concrete",cx,base+14.5,cy+o.h/2+0.9,17,29,1.8,C(0.9),26);
        box("wood",cx,base+13,cy+o.h/2+1.6,13,26,1.6,[0.72,0.64,0.56,1],24);
        box("dark",cx+4.6,base+13,cy+o.h/2+2.6,1.6,1.6,1.2,[0.8,0.7,0.4,1],8);
        box("concrete",cx,base+1.6,cy+o.h/2+5,20,3.4,9,C(0.86),26);
        tfPush([cx,base+30.5,cy+o.h/2+4.6],[1,0,0],[0,0.86,0.5],[0,-0.5,0.86]);
        box(o.kind==="house"?"roof":"plain",0,0,0,24,1.6,10.5,
          o.kind==="house"?C(0.94):[0.72,0.42,0.3,1],26);
        tfPop();
        box("dark",cx+11.5,base+27,cy+o.h/2+1.8,3,4.4,3,[0.3,0.3,0.3,1],10);
        box("glow",cx+11.5,base+26.4,cy+o.h/2+2.2,2.2,2.6,2.2,[1,0.82,0.52,0.85],8);
        if (oi%2===0) {
          box("wood",cx-o.w*0.3,base+24,cy+o.h/2+1.4,22,8,1.4,[0.88,0.84,0.76,1],22);
          box("plain",cx-o.w*0.3,base+24,cy+o.h/2+2.3,17,2.6,0.8,[0.36,0.4,0.42,1],16);
        }
        /* AC unit + drainpipe on a side wall */
        box("metal",cx-o.w/2-2.6,base+34,cy+o.h*0.18,5,10,12,[0.84,0.85,0.83,1],22);
        cyl("dark",cx+o.w/2+1.6,base+hh/2,cy-o.h/2+5,1.3,1.3,hh,6,[0.44,0.44,0.44,1],12,false);
        break;
      }
      case "warehouse": {
        box("metal",cx,base+34,cy,o.w,68,o.h,C(0.96),58);
        box("concrete",cx,base+3,cy,o.w+5,7,o.h+5,C(0.8),42);
        roofPrism(cx,base+68,cy,o.w,o.h,17,"rust",C(0.9),o.w>=o.h);
        for (const sx of [-1,1]) /* roof vents */
          cyl("metal",cx+sx*o.w*0.28,base+82,cy,5,6.4,10,8,C(0.92),22);
        /* sectional roller door with slats + frame */
        box("concrete",cx,base+19,cy+o.h/2+0.8,40,38,1.8,C(0.88),30);
        for (let i=0;i<6;i++)
          box("metal",cx,base+5.4+i*5.6,cy+o.h/2+1.8,34,4.9,1.2,[0.72,0.74,0.72,1],26);
        box("dark",cx,base+33,cy+o.h/2+2,26,5,1.2,[0.2,0.26,0.32,1],18);
        for (let i=0;i<3;i++) box("rust",cx-o.w/2+16+i*22,base+8,cy+o.h/2+8,13,16,13,C(0.9),26);
        box("plain",cx+o.w*0.32,base+52,cy+o.h/2+1.2,26,10,1.4,[0.86,0.82,0.74,1],22);
        box("plain",cx+o.w*0.32,base+52,cy+o.h/2+2.1,20,3,0.8,[0.7,0.36,0.24,1],16);
        break;
      }
      case "bunker": {
        tapered("concrete",cx,cy,base,base+30,o.w+8,o.h+8,o.w-8,o.h-8,0,0,C(0.94),44);
        box("concrete",cx,base+35,cy,o.w-2,10,o.h-2,C(0.86),40);
        box("dark",cx,base+24,cy+o.h/2-2,o.w*0.52,6,3,[0.1,0.1,0.1,1],20);
        box("dark",cx,base+24,cy-o.h/2+2,o.w*0.52,6,3,[0.1,0.1,0.1,1],20);
        box("concrete",cx,base+24,cy+o.h/2+0.6,o.w*0.58,2.4,2.4,C(0.98),26);
        box("concrete",cx,base+19.4,cy+o.h/2+0.6,o.w*0.58,2.4,2.4,C(0.98),26);
        /* sand/dirt dusting on the concrete roof + spare track links */
        disc(desert?"sand":"dirt",cx,base+40.6,cy,Math.min(o.w,o.h)*0.52,C(0.92),16);
        for (let i=0;i<3;i++)
          box("track",cx-o.w*0.3+i*9,base+42,cy+o.h*0.28,7.6,2.6,5.4,[0.6,0.58,0.54,1],16);
        cyl("dark",cx+o.w*0.36,base+52,cy-o.h*0.3,0.6,0.3,26,5,[0.3,0.3,0.3,1],8,false);
        break;
      }
      case "tower": {
        const mat=desert?"sandstonePlain":"wood";
        tapered(mat,cx,cy,base,base+86,o.w,o.h,o.w*0.72,o.h*0.72,0,0,C(0.97),44);
        box("wood",cx,base+92,cy,o.w*0.96,7,o.h*0.96,C(0.9),36);
        for (const sx of [-1,1]) for (const sz of [-1,1])
          box("wood",cx+sx*o.w*0.42,base+102,cy+sz*o.h*0.42,4,15,4,C(0.88),20);
        roofPrism(cx,base+108,cy,o.w*1.05,o.h*1.05,17,desert?"sandstonePlain":"roof",C(0.94),true);
        box("dark",cx,base+62,cy+o.h*0.4,12,16,2,[0.12,0.12,0.13,1],18);
        /* platform railing + sandbags + searchlight */
        for (const sd of [-1,1]) {
          box("wood",cx,base+104,cy+sd*o.h*0.46,o.w*0.94,1.6,1.6,C(0.9),24);
          box("wood",cx+sd*o.w*0.46,base+104,cy,1.6,1.6,o.h*0.94,C(0.9),24);
          for (let i=0;i<4;i++)
            sphere("dirt",cx-o.w*0.33+i*o.w*0.22,base+98.5,cy+sd*o.h*0.4,8,4,5.4,7,4,
              [0.94,0.88,0.74,1],0.1,24);
        }
        cyl("dark",cx,base+100,cy+o.h*0.24,4.6,5.4,6,9,[0.34,0.36,0.38,1],16);
        disc("glow",cx,base+103.4,cy+o.h*0.24,4,[1,0.9,0.66,0.8],10);
        /* ladder rungs up the south face */
        for (let i=0;i<9;i++)
          box("dark",cx-o.w*0.24,base+12+i*8.4,cy+o.h*0.44,9,1.4,1.4,[0.4,0.4,0.4,1],12);
        break;
      }
      case "wall": {
        const mat=desert?"sandstonePlain":"stone";
        const horiz=o.w>=o.h, len=horiz?o.w:o.h;
        box(mat,cx,base+15,cy,o.w,32,o.h,C(0.96),46);
        box("concrete",cx,base+33,cy,o.w+3,4.4,o.h+3,C(0.9),38);
        const nP=Math.max(2,Math.round(len/150));
        for (let i=0;i<=nP;i++){ /* buttress piers with caps */
          const t=i/nP-0.5;
          const x=cx+(horiz?t*len:0), y=cy+(horiz?0:t*len);
          box(mat,x,base+17,y,horiz?17:o.w+7,36,horiz?o.h+7:17,C(1.02),40);
          box("concrete",x,base+36.4,y,horiz?20:o.w+10,3.6,horiz?o.h+10:20,C(0.92),34);
        }
        break;
      }
      case "stonewall": {
        box("stone",cx,base+11,cy,o.w,23,o.h,C(0.96),36);
        box("concrete",cx,base+24.2,cy,Math.max(6,o.w-3),3.8,Math.max(6,o.h-3),C(0.94),32);
        const horizW=o.w>=o.h, lenW=horizW?o.w:o.h, nCap=Math.max(2,Math.round(lenW/34));
        for (let i=0;i<nCap;i++){
          const t=(i+0.5)/nCap-0.5;
          box("stone",cx+(horizW?t*o.w:0),base+27.6,cy+(horizW?0:t*o.h),
            horizW?15:Math.max(7,o.w-5),3.2,horizW?Math.max(7,o.h-5):15,C(1.04),24);
        }
        break;
      }
      case "barrier": {
        /* jersey barrier profile */
        const horiz=o.w>=o.h, len=horiz?o.w:o.h;
        tfPush([cx,base,cy],horiz?[1,0,0]:[0,0,1],[0,1,0],horiz?[0,0,1]:[-1,0,0]);
        box("concrete",0,4,0,len,8,15,C(0.92),40);
        tapered("concrete",0,0,8,18,len,12,len,6.5,0,0,C(0.98),40);
        box("plain",0,14.5,5.4,len,3.4,0.8,[0.85,0.4,0.24,1],40);
        box("plain",0,14.5,-5.4,len,3.4,0.8,[0.85,0.4,0.24,1],40);
        tfPop();
        break;
      }
      case "hedgehog": {
        for (const a of [0.6,2.2,3.8]) {
          tfPush([cx,base+8,cy],[Math.cos(a),0.62,Math.sin(a)],[0,1,0],[-Math.sin(a),0,Math.cos(a)]);
          box("metal",0,0,0,36,4.4,4.4,[0.42,0.4,0.38,1],24);
          tfPop();
        }
        break;
      }
      case "teeth": {
        const horiz=o.w>=o.h, len=horiz?o.w:o.h, n=Math.max(2,Math.round(len/26));
        for (let i=0;i<n;i++){
          const t=(i+0.5)/n-0.5;
          const x=cx+(horiz?t*o.w:0), y=cy+(horiz?0:t*o.h);
          tapered("concrete",x,y,base,base+15,20,20,7,7,0,0,C(0.95),30);
        }
        break;
      }
      case "hedge": { /* legacy kind: rendered as a stone wall */
        box("stone",cx,base+11,cy,o.w,23,o.h,C(0.96),36);
        box("concrete",cx,base+24,cy,Math.max(6,o.w-3),3.6,Math.max(6,o.h-3),C(0.92),32);
        break;
      }
      case "sandbag": {
        const horiz=o.w>=o.h, len=horiz?o.w:o.h, n=Math.max(2,Math.round(len/17));
        for (let r=0;r<3;r++) for (let i=0;i<n;i++){
          const t=(i+0.5)/n-0.5;
          const x=cx+(horiz?t*o.w:(r-1)*4), y=cy+(horiz?(r-1)*4:t*o.h);
          sphere("dirt",x,base+4.5+r*4.6,y,horiz?10.5:7.4,4.8,horiz?7.4:10.5,8,5,
            shadeCol([0.96,0.9,0.76,1],0.86+hash(oi*9+i,r)*0.26),0.08,26);
        }
        break;
      }
      case "ruin": {
        const mat=desert?"sandstonePlain":"brick";
        box(mat,cx-o.w*0.22,base+24,cy-o.h*0.2,o.w*0.56,50,o.h*0.6,C(0.92),46);
        box(mat,cx+o.w*0.3,base+13,cy+o.h*0.24,o.w*0.4,28,o.h*0.5,C(0.88),42);
        box(mat,cx-o.w*0.34,base+34,cy+o.h*0.3,14,70,14,C(0.9),36);
        /* jagged broken wall tops */
        for (let i=0;i<6;i++){
          const bx=cx-o.w*0.46+i*o.w*0.1, bh=4+hash(oi,i)*13;
          box(mat,bx,base+49+bh/2,cy-o.h*0.44,o.w*0.11,bh,7,C(0.9),34);
        }
        for (let i=0;i<4;i++){
          const bx=cx+o.w*0.14+i*o.w*0.11, bh=3+hash(i,oi)*9;
          box(mat,bx,base+27+bh/2,cy+o.h*0.44,o.w*0.11,bh,7,C(0.86),32);
        }
        /* empty window holes + charred beams */
        box("dark",cx-o.w*0.3,base+33,cy-o.h*0.2+o.h*0.31,13,19,1.6,[0.08,0.08,0.09,1],16);
        box("dark",cx-o.w*0.08,base+33,cy-o.h*0.2+o.h*0.31,13,19,1.6,[0.08,0.08,0.09,1],16);
        box("dark",cx+o.w*0.3,base+16,cy+o.h*0.24+o.h*0.26,12,16,1.6,[0.08,0.08,0.09,1],16);
        sphere("concrete",cx+6,base+4,cy+8,22,7,17,9,5,[0.6,0.58,0.54,1],0.5,38);
        for (let i=0;i<5;i++)
          sphere("concrete",cx+(hash(oi,i)-0.5)*o.w,base+3,cy+(hash(i,oi)-0.5)*o.h,
            6+hash(i,4)*7,4,5.4,7,4,[0.62,0.6,0.56,1],0.55,32);
        tfPush([cx,base,cy],[0.7,0,0.7],[0,1,0],[-0.7,0,0.7]);
        box("wood",0,16,0,54,4,5,[0.4,0.34,0.27,1],28);
        box("wood",6,9,10,40,3.4,4.4,[0.36,0.3,0.24,1],26);
        tfPop();
        break;
      }
      case "haystack": {
        cyl("hay",cx,base+13,cy,o.w*0.47,o.w*0.41,26,13,[0.82,0.76,0.62,1],36);
        cyl("hay",cx,base+36,cy,o.w*0.41,3,22,13,[0.94,0.86,0.68,1],36);
        for (const hy of [8,20,31])
          cyl("wood",cx,base+hy,cy,o.w*0.475-(hy>24?o.w*0.05:0),o.w*0.475-(hy>24?o.w*0.05:0),
            1.6,13,[0.7,0.62,0.5,1],26,false);
        cyl("wood",cx,base+49,cy,1.4,1,7,6,[0.66,0.58,0.48,1],12,false);
        disc("soft",cx,base+0.7,cy,o.w*0.58,[0,0,0,0.26],16);
        break;
      }
      case "wreck": {
        const ang=hash(oi,3)*1.4-0.7;
        tfPush([cx,base,cy],[Math.cos(ang),0,Math.sin(ang)],[0,1,0],[-Math.sin(ang),0,Math.cos(ang)]);
        box("track",0,7,-15,72,14,13,[0.5,0.48,0.45,1],30);
        box("track",0,7,15,72,14,13,[0.5,0.48,0.45,1],30);
        tapered("rust",0,0,12,24,66,36,56,30,-3,0,[0.52,0.46,0.4,1],36);
        for (const sd of [-1,1]) for (let i=0;i<5;i++) {
          tfLocal([-26+i*13,6.4,sd*21.6],...rotX(Math.PI/2));
          cyl("rust",0,0,0,5.4,5.4,2.4,9,[0.44,0.4,0.36,1],16);
          tfPop();
        }
        cyl("rust",-4,29,0,15,12.5,11,12,[0.48,0.42,0.38,1],30);
        tfLocal([-9,36.5,-6],...rotX(0.7));
        cyl("rust",0,0,0,6.4,6.4,1.8,9,[0.4,0.36,0.32,1],16); /* blown-open hatch */
        tfPop();
        tfLocal([8,28,0],...rotZ(-0.16));
        cyl("dark",16,0,0,2.6,1.9,34,8,[0.28,0.28,0.28,1],20);
        cyl("dark",33,0,0,3.4,3.4,5,8,[0.24,0.24,0.24,1],14);
        tfPop();
        disc("soft",0,0.8,0,44,[0.05,0.04,0.04,0.5],16);
        for (let i=0;i<5;i++) sphere("concrete",cx+(hash(oi,i)-0.5)*70,base+3,cy+(hash(i,oi)-0.5)*50,
          7+hash(i,3)*7,4,6,6,3,[0.58,0.56,0.52,1],0.5,30);
        tfPop();
        break;
      }
      case "rock": {
        const big=o.w>180||o.h>180;
        const hh=o.ledge?46:big?118:78;
        rockForm(cx,base,cy,o.w*0.54,hh*0.66,o.h*0.54,C(0.92));
        if (big) { /* mesa cap with strata ledges */
          mesa(cx,cy,Math.min(o.w,o.h)*0.42,hh*1.12,C(0.98),"rock",desert?"sand":"dirt");
        }
        for (let i=0;i<3;i++) /* strata ledge slabs */
          box("rock",cx+(hash(oi,i)-0.5)*o.w*0.5,base+hh*(0.3+i*0.18),cy+o.h*0.4,
            o.w*0.34,4.4,13,C(1.04),44);
        break;
      }
      case "fueltank": {
        cyl("metal",cx,base+30,cy,o.w*0.46,o.w*0.46,60,14,[1.02,0.94,0.86,1],54);
        sphere("metal",cx,base+60,cy,o.w*0.46,11,o.w*0.46,14,4,[1.05,0.97,0.89,1],0,54);
        cyl("rust",cx,base+16,cy,o.w*0.475,o.w*0.475,7,14,C(0.9),44,false);
        cyl("rust",cx,base+46,cy,o.w*0.475,o.w*0.475,5,14,C(0.9),44,false);
        box("plain",cx,base+34,cy+o.w*0.465,17,13,1,[0.82,0.36,0.2,1],20);
        box("plain",cx,base+34,cy+o.w*0.472,12,3,0.8,[0.95,0.93,0.88,1],14);
        box("metal",cx+o.w*0.3,base+72,cy,5,12,5,C(0.9),18);
        cyl("metal",cx-o.w*0.24,base+70,cy+o.w*0.14,7,7,4,10,C(0.94),24);
        /* access ladder + safety cage hoops */
        for (const sd of [-1,1])
          box("dark",cx+sd*4.6,base+31,cy+o.w*0.478,1.3,62,1.3,[0.42,0.42,0.42,1],12);
        for (let i=0;i<11;i++)
          box("dark",cx,base+6+i*5.6,cy+o.w*0.478,9.4,1.1,1.1,[0.46,0.46,0.46,1],10);
        for (let i=0;i<4;i++)
          cyl("dark",cx,base+22+i*13,cy+o.w*0.478,7.4,7.4,1.1,10,[0.5,0.5,0.5,1],16,false);
        /* bund wall + connecting pipe */
        ringFlat("concrete",cx,base+2.4,cy,o.w*0.56,o.w*0.66,C(0.86),22);
        tfPush([cx+o.w*0.52,base+9,cy],[1,0,0],[0,1,0],[0,0,1]);
        tfLocal([14,0,0],...rotZ(Math.PI/2));
        cyl("metal",0,0,0,4.6,4.6,30,8,[0.9,0.86,0.8,1],24);
        tfPop(); tfPop();
        break;
      }
      case "pipeline": {
        const horiz=o.w>=o.h, len=horiz?o.w:o.h;
        tfPush([cx,base,cy],horiz?[1,0,0]:[0,0,1],[0,1,0],horiz?[0,0,1]:[-1,0,0]);
        tfLocal([0,17,0],...rotZ(Math.PI/2));
        cyl("metal",0,0,0,8.6,8.6,len,10,[0.94,0.9,0.84,1],40);
        tfPop();
        for (let d=-len/2+18;d<len/2;d+=56){
          box("concrete",d,6,0,11,12,15,C(0.88),26);
          tfLocal([d,17,0],...rotZ(Math.PI/2));
          cyl("rust",0,0,0,9.8,9.8,5,11,C(0.9),30,false);
          tfPop();
        }
        /* valve station mid-span */
        cyl("metal",0,30,0,3,3,12,8,[0.88,0.84,0.78,1],18);
        tfLocal([0,38,0],...rotX(Math.PI/2));
        cyl("rust",0,0,0,7,7,1.8,12,[0.78,0.42,0.3,1],20,false);
        tfPop();
        box("rust",0,38,0,13,1.6,1.6,[0.7,0.38,0.28,1],14);
        box("rust",0,38,0,1.6,1.6,13,[0.7,0.38,0.28,1],14);
        tfPop();
        break;
      }
      case "hill": case "embankment": case "dune": {
        /* terrain already rises; add crest detail: rocks / scrub / sand lip */
        const n=o.kind==="embankment"?6:11;
        for (let i=0;i<n;i++){
          const x=o.x+hash(oi,i)*o.w, y=o.y+hash(i,oi)*o.h;
          const h=terrainHeight(x,y,desert);
          sphere("rock",x,h+2,y,6+hash(i,3)*8,4.2,5.4,8,5,
            desert?[0.9,0.84,0.76,1]:[0.78,0.76,0.7,1],0.5,36);
        }
        break;
      }
      case "crater": case "trench": {
        const horiz=o.w>=o.h;
        ringFlat("dirt",cx,base+2.2,cy,Math.min(o.w,o.h)*0.34,Math.max(o.w,o.h)*0.52,[0.66,0.58,0.48,1],22);
        for (let i=0;i<6;i++){
          const x=o.x+hash(oi,i)*o.w, y=o.y+hash(i,oi)*o.h;
          sphere("dirt",x,terrainHeight(x,y,desert)+2,y,7+hash(i,5)*8,3.4,6,6,3,[0.72,0.64,0.52,1],0.4,30);
        }
        if (o.kind==="trench") {
          const len=horiz?o.w:o.h, n=Math.max(3,Math.round(len/26));
          for (let i=0;i<n;i++){
            const t=(i+0.5)/n-0.5;
            const x=cx+(horiz?t*o.w:-o.w/2-4), y=cy+(horiz?-o.h/2-4:t*o.h);
            sphere("dirt",x,terrainHeight(x,y,desert)+4,y,horiz?13:7,5,horiz?7:13,6,3,[0.8,0.72,0.58,1],0.2,28);
          }
        }
        break;
      }
      default: {
        box(desert?"sandstone":"stone",cx,base+H/2,cy,o.w,H,o.h,C(1),48);
      }
    }
  }
  function buildTree(t, desert) {
    const base=terrainHeight(t.x,t.y,desert)-1;
    if (desert) {
      /* date palm: curved ringed trunk, bent frond strips, date clusters */
      const lean=hash(t.x,t.y)*0.55-0.27, leanA=hash(t.y,t.x)*6.28;
      const H=96+hash(t.x*3,t.y)*34;
      const segs=7, segH=H/segs;
      let x=t.x, y=t.y;
      for (let i=0;i<segs;i++){
        const f=i/segs;
        const nx=t.x+Math.cos(leanA)*lean*f*f*46, ny=t.y+Math.sin(leanA)*lean*f*f*46;
        const r0=4.3-f*1.5;
        cyl("palmTrunk",nx,base+segH*(i+0.5),ny,r0,r0-0.22,segH+2.4,9,
          shadeCol([0.96,0.92,0.86,1],0.9+f*0.16),20,false);
        x=nx; y=ny;
      }
      const topY=base+H+3;
      cyl("palmTrunk",x,topY-3,y,5.6,4.4,8,9,[0.82,0.78,0.68,1],18,false);
      /* dead frond skirt */
      for (let i=0;i<7;i++){
        const a=i/7*6.29+hash(t.x,i)*0.6;
        leafCard("frond",x+Math.cos(a)*11,topY-13,y+Math.sin(a)*11,30,13,a+1.57,0.5,
          [0.78,0.66,0.42,1],0.25);
      }
      /* living fronds: 3-segment drooping strips */
      const fronds=12;
      for (let i=0;i<fronds;i++){
        const a=i/fronds*Math.PI*2+hash(t.x,i*3)*0.45;
        const len=46+hash(i,t.y)*17;
        const lift=0.26+hash(i*7,t.x)*0.24;
        const dirx=Math.cos(a), dirz=Math.sin(a);
        const perpx=-dirz, perpz=dirx;
        let px=x, py=topY+2, pz=y;
        for (let k=0;k<3;k++){
          const t0=k/3, t1=(k+1)/3;
          const pt=(tt)=>[x+dirx*len*tt,
            topY+2+Math.sin(tt*Math.PI*0.72)*len*lift-tt*tt*len*0.6,
            y+dirz*len*tt];
          const A=pt(t0), Bp=pt(t1);
          const w0=9.5*(1-t0*0.55), w1=9.5*(1-t1*0.55);
          const col=shadeCol([0.82,0.88,0.74,1],0.84+hash(i,k)*0.3);
          quad("frond",
            [A[0]-perpx*w0,A[1],A[2]-perpz*w0],[Bp[0]-perpx*w1,Bp[1],Bp[2]-perpz*w1],
            [Bp[0]+perpx*w1,Bp[1],Bp[2]+perpz*w1],[A[0]+perpx*w0,A[1],A[2]+perpz*w0],
            col,[t0,0,t1,1],{ n:[0,1,0], sway:[0.15+t0*0.5,0.15+t1*0.5,0.15+t1*0.5,0.15+t0*0.5] });
          px=Bp[0]; py=Bp[1]; pz=Bp[2];
        }
      }
      /* date clusters */
      for (let i=0;i<3;i++){
        const a=hash(t.y,i*5)*6.29;
        const dx=x+Math.cos(a)*6.4, dy=y+Math.sin(a)*6.4;
        cyl("wood",dx,topY-4,dy,0.8,0.8,7,5,[0.7,0.6,0.44,1],8,false);
        sphere("plain",dx,topY-11,dy,3.3,5.4,3.3,8,5,[0.74,0.48,0.26,1],0.24,16);
      }
      disc("soft",t.x,base+1.2,t.y,19,[0,0,0,0.38],14);
    } else {
      /* broadleaf tree: tapered bark trunk, branches, leaf-card canopy */
      const trunkH=36+t.r*0.85;
      cyl("bark",t.x,base+trunkH/2,t.y,5.4,3.1,trunkH,10,[0.9,0.85,0.79,1],24,false);
      cyl("bark",t.x,base+2.6,t.y,7.6,5.2,5.4,10,[0.84,0.79,0.73,1],20,false);
      const cr=t.r*1.6;
      const colBase=[0.88,0.92,0.82,1];
      const branchEnds=[];
      const nb=5;
      for (let i=0;i<nb;i++){
        const a=i/nb*6.29+hash(t.x,i)*0.9;
        const reach=cr*(0.5+hash(i,t.y)*0.34);
        const rise=trunkH*0.34+hash(i*3,t.x)*cr*0.4;
        const ex=t.x+Math.cos(a)*reach, ey=t.y+Math.sin(a)*reach;
        const eyH=base+trunkH-6+rise;
        tfPush([t.x,base+trunkH-8,t.y],
          vnorm([Math.cos(a)*reach,rise+2,Math.sin(a)*reach]),[0,1,0],
          [-Math.sin(a),0,Math.cos(a)]);
        const bl=Math.hypot(reach,rise+2);
        cyl("bark",bl/2,0,0,2.5,1.15,bl,7,[0.88,0.83,0.77,1],18,false);
        tfPop();
        branchEnds.push([ex,eyH,ey]);
        leafCluster("foliage",ex,eyH+cr*0.22,ey,cr*0.56,
          shadeCol(colBase,0.88+hash(i,t.x)*0.24),12,0.86);
      }
      leafCluster("foliage",t.x,base+trunkH+cr*0.62,t.y,cr*0.82,colBase,17,0.9);
      leafCluster("foliage",t.x,base+trunkH+cr*1.08,t.y,cr*0.5,
        shadeCol(colBase,1.12),11,0.85);
      disc("soft",t.x,base+1.1,t.y,cr*1.05,[0,0,0,0.4],16);
    }
  }

  /* ---------- dynamic scene: tanks & entities ---------- */
  function buildTank(def, team, x, y, hullA, turretA, opts) {
    opts = opts || {};
    const scale = opts.scale || 1;
    const desert = CURMAP.id === "desert";
    const bodyHex = opts.dead ? "#45453f" : (opts.bodyColor || def.color);
    const darkHex = opts.dead ? "#33332e" : (opts.darkColor || def.dark);
    const camoMat = desert && !opts.bodyColor ? "camoDesert" : "camo";
    const body = (desert && !opts.bodyColor && !opts.dead)
      ? tint("#8a7f5c", 1.06) : tint(bodyHex, 1.04);
    const dark = tint(darkHex, 1.38);
    const teamCol = parseColor(opts.color || TEAM_COLORS[team] || "#888");
    const L = def.hullL*scale, W = def.hullW*scale;
    const detail = opts.detail !== false;
    const baseY = elevationAt(x, y);
    /* contact shadow blob (grounds the tank even without shadow map) */
    disc("soft", x, baseY+0.7, y, L*0.66, [0,0,0,0.4], 18);
    disc("soft", x, baseY+0.9, y, L*0.46, [0,0,0,0.34], 16);
    const ent = opts.ent || null;
    let pitch = ent ? (ent.pitch || 0) : 0, roll = ent ? (ent.roll || 0) : 0;
    let tossLift = 0, fallSink = 0;
    if (ent && ent.falling) {
      const fp = clamp(1 - (ent.fallT || 0) / 0.85, 0, 1);
      fallSink = fp * fp * 44 * scale;
      pitch += fp * 0.42;
      roll += fp * 0.3 * (ent.trackSide || 1);
    }
    if (ent && ent.tossAt) {
      const tp = (performance.now() - ent.tossAt) / 1150;
      if (tp >= 0 && tp < 1) {
        tossLift = Math.sin(tp * Math.PI) * 30 * scale;
        roll += Math.sin(tp * Math.PI) * 0.85 * (ent.tossDir || 1);
        pitch += Math.sin(tp * Math.PI * 0.9) * 0.4;
      }
    }
    const t0 = tfAt(x, y, hullA, pitch, roll);
    t0.o[1] += tossLift - fallSink;
    tfPush(t0.o, t0.x, t0.y, t0.z);
    /* tracks + wheels: tread scroll + wheel spin matched to each
       track's ground travel (left/right differ in turns) */
    const wh = WHEELS[def.id] || { n:6, r:3.6 };
    for (const sd of [-1,1]) {
      const tread = ent ? (sd < 0 ? (ent.treadL || 0) : (ent.treadR || 0)) : 0;
      const zc = sd * (W / 2 - 1), tw = 11 * scale;
      /* dark inner band behind the links + hull-side AO shadow */
      trackBox(0, 7.6*scale, zc, L*0.99, 13.6*scale, tw*0.82, [0.42,0.4,0.37,1], tread);
      box("dark", 0, 12*scale, sd*(W/2-6.4*scale), L*0.94, 13*scale, 1.4, [0.16,0.16,0.15,1], 20);
      box("dark",0,15.6*scale,zc,L*0.98,2.2*scale,12.4*scale,dark,30); /* fender */
      if (detail) {
        /* Individual chain links running the full track loop: bottom
           run, wrap around idler/sprocket, sagging top run. Links
           march at exactly this track's ground speed (tread travel),
           so the chain never slides against the ground. Each link =
           pad + grouser bar + centre guide tooth + end pin. */
        const ex = L/2 - 6.2*scale, cyT = 8*scale, rT = 5.9*scale;
        const sag = 1.7*scale, pitchL = 5.3*scale;
        const straight = ex * 2, arc = Math.PI * rT;
        const perim = straight * 2 + arc * 2;
        const nLinks = Math.max(14, Math.round(perim / pitchL));
        const linkAt = (sv) => {
          let u = ((sv % perim) + perim) % perim;
          if (u < straight) return [-ex + u, cyT - rT, 0];                    /* bottom, fwd */
          u -= straight;
          if (u < arc) { const a = -Math.PI/2 + u / rT;                        /* front wrap */
            return [ex + Math.cos(a)*rT, cyT + Math.sin(a)*rT, a + Math.PI/2]; }
          u -= arc;
          if (u < straight) { const t = u / straight;                          /* top, sagging */
            return [ex - u, cyT + rT - Math.sin(t*Math.PI)*sag,
              Math.PI + Math.atan2(-Math.cos(t*Math.PI)*sag*Math.PI/straight, 1)]; }
          u -= straight;
          const a = Math.PI/2 + u / rT;                                        /* rear wrap */
          return [-ex + Math.cos(a)*rT, cyT + Math.sin(a)*rT, a + Math.PI/2];
        };
        const brokenSide = !!(ent && ent.trackBroken && sd === (ent.trackSide || 1));
        for (let li = 0; li < nLinks; li++) {
          if (brokenSide && li % 9 >= 6) continue; /* torn gap in the chain */
          const [lx, ly, la] = linkAt(li * pitchL - tread);
          tfLocal([lx, ly, zc], ...rotZ(la));
          box("track", 0, 0, 0, pitchL*0.88, 2.3*scale, tw,
            brokenSide ? [0.5,0.36,0.28,1] : [0.92,0.9,0.86,1], 15);
          box("dark", 0, 1.65*scale, 0, pitchL*0.42, 1.25*scale, tw*0.94,
            [0.3,0.29,0.27,1], 12);                                            /* grouser */
          box("dark", 0, -2.1*scale, 0, 2.3*scale, 2.3*scale, 2.7*scale,
            [0.34,0.33,0.31,1], 10);                                           /* guide tooth */
          tfLocal([pitchL*0.44, 0, 0], ...rotX(Math.PI/2));
          cyl("metal", 0, 0, 0, 0.85*scale, 0.85*scale, tw*0.98, 6,
            [0.62,0.6,0.56,1], 10);                                            /* pin */
          tfPop();
          tfPop();
        }
      } else {
        trackBox(0,7.5*scale,zc,L*1.02,15*scale,tw,[0.8,0.78,0.74,1],tread);
      }
      if (detail) for (let i=0;i<wh.n;i++){
        const wx=-L/2+8*scale+i*(L-16*scale)/Math.max(1,wh.n-1);
        tfLocal([wx,6.4*scale,sd*(W/2+4.6*scale)],...rotX(Math.PI/2));
        cyl("dark",0,0,0,wh.r*scale,wh.r*scale,2.2*scale,13,tint(darkHex,1.55),16);
        cyl(camoMat,0,0,0,wh.r*0.74*scale,wh.r*0.74*scale,2.45*scale,13,body,14);
        cyl("plain",0,0,0,wh.r*0.38*scale,wh.r*0.38*scale,2.9*scale,9,body,12);
        const spin = -tread / Math.max(1, wh.r * scale);
        for (let sp2 = 0; sp2 < 3; sp2++) {
          tfLocal([0,0,0],...rotY(spin + sp2 * Math.PI * 2 / 3));
          box("plain",wh.r*0.52*scale,0,0,wh.r*1.05*scale,2.9*scale,1.7*scale,tint(darkHex,1.9),10);
          tfPop();
        }
        /* hub bolts */
        for (let hb = 0; hb < 5; hb++) {
          const ba = spin + hb / 5 * Math.PI * 2;
          cyl("metal", Math.cos(ba)*wh.r*0.3*scale, sd*1.55*scale, Math.sin(ba)*wh.r*0.3*scale,
            0.62*scale, 0.62*scale, 0.9*scale, 5, [0.66,0.64,0.6,1], 8);
        }
        tfPop();
      }
      if (detail) { /* return rollers + toothed sprocket + idler */
        for (let i=0;i<3;i++){
          const wx=-L*0.3+i*L*0.3;
          tfLocal([wx,13.2*scale,sd*(W/2+4.4*scale)],...rotX(Math.PI/2));
          cyl("dark",0,0,0,2.1*scale,2.1*scale,2*scale,9,tint(darkHex,1.5),12);
          cyl("plain",0,0,0,0.9*scale,0.9*scale,2.4*scale,7,body,10);
          tfPop();
          box("dark",wx,14.6*scale,sd*(W/2+2.2*scale),2.2*scale,3.4*scale,4.6*scale,
            [0.3,0.3,0.29,1],10); /* roller bracket */
        }
        for (const [exx, isSprocket] of [[-L/2+6.2*scale, false], [L/2-6.2*scale, true]]) {
          tfLocal([exx,8*scale,sd*(W/2+4.6*scale)],...rotX(Math.PI/2));
          cyl("dark",0,0,0,4.7*scale,4.7*scale,2.3*scale,13,tint(darkHex,1.5),14);
          cyl(camoMat,0,0,0,3.1*scale,3.1*scale,2.55*scale,11,body,12);
          cyl("plain",0,0,0,1.7*scale,1.7*scale,3*scale,8,body,10);
          const spin2 = -tread / (5.9 * scale);
          if (isSprocket) for (let tooth = 0; tooth < 9; tooth++) {
            const ta = spin2 + tooth / 9 * Math.PI * 2;
            tfLocal([Math.cos(ta)*5.1*scale, 0, Math.sin(ta)*5.1*scale], ...rotY(-ta));
            box("metal", 0, 0, 0, 2.1*scale, 2.2*scale, 1.9*scale, [0.5,0.48,0.45,1], 10);
            tfPop();
          } else for (let hb = 0; hb < 6; hb++) {
            const ba = spin2 + hb / 6 * Math.PI * 2;
            cyl("metal", Math.cos(ba)*2.3*scale, sd*1.5*scale, Math.sin(ba)*2.3*scale,
              0.6*scale, 0.6*scale, 0.9*scale, 5, [0.66,0.64,0.6,1], 8);
          }
          tfPop();
        }
        box("dark",-L*0.53,9*scale,zc,2.2*scale,13*scale,11.5*scale,
          [0.3,0.3,0.29,1],16); /* mud flap */
      }
      /* side skirt hints on heavies */
      if (def.id==="tiger"||def.id==="is2"||opts.boss)
        box(camoMat,0,12*scale,sd*(W/2+3.4*scale),L*0.86,9*scale,1.6,body,40);
      /* destroyed track: dangling torn chain + scorched exposed wheels */
      if (ent && ent.trackBroken && sd === (ent.trackSide || 1)) {
        for (let di = 0; di < 6; di++) {
          tfLocal([L*0.34 - di*4.6*scale, 9*scale - di*2.1*scale, sd*(W/2+3.2*scale)],
            ...rotZ(-0.5 - di*0.16));
          box("track", 0, 0, 0, 5*scale, 2.2*scale, tw*0.92, [0.42,0.3,0.24,1], 12);
          box("dark", 0, 1.6*scale, 0, 2.2*scale, 1.2*scale, tw*0.86, [0.2,0.18,0.16,1], 10);
          tfPop();
        }
        box("dark", L*0.18, 7*scale, sd*(W/2+4.9*scale), L*0.4, 9*scale, 1.1,
          [0.14,0.12,0.1,0.92], 16);
      }
    }
    /* hull: sloped glacis front, tapered deck */
    tapered(camoMat,0,0,10*scale,20*scale,L,W*0.92,L*0.9,W*0.86,-L*0.03,0,body,27);
    tfLocal([L*0.42,14*scale,0],...rotZ(-0.62));
    box(camoMat,0,0,0,L*0.3,3*scale,W*0.8,body,40); /* glacis plate */
    tfPop();
    box(camoMat,-L*0.06,21*scale,0,L*0.72,2.6*scale,W*0.8,body,27); /* deck */
    /* engine deck grilles + exhausts + stowage */
    if (detail) {
      box("dark",-L*0.34,22.6*scale,0,L*0.26,1.6,W*0.62,[0.24,0.24,0.23,1],22);
      for (const sd of [-1,1]) {
        tfLocal([-L*0.5,17*scale,sd*W*0.3],...rotZ(Math.PI/2));
        cyl("rust",0,0,0,2.6*scale,2.6*scale,13*scale,7,[0.8,0.7,0.62,1],16);
        tfPop();
        box("wood",-L*0.18,23.4*scale,sd*W*0.34,16*scale,4.4*scale,7*scale,[0.9,0.85,0.78,1],24);
      }
      box("plain",L*0.47,18*scale,-W*0.3,3,4.4*scale,5*scale,[1,0.94,0.72,1],14); /* headlight */
      box("plain",L*0.47,18*scale,W*0.3,3,4.4*scale,5*scale,[1,0.94,0.72,1],14);
      for (const sd of [-1,1]) { /* headlight guards + tow hooks */
        box("dark",L*0.485,21.4*scale,sd*W*0.3,2.4,1.1,6.4*scale,[0.32,0.32,0.3,1],10);
        box("dark",L*0.5,11*scale,sd*W*0.24,4*scale,3*scale,2.4*scale,[0.36,0.36,0.34,1],10);
        /* tow cable along the hull side */
        tfLocal([0,18.6*scale,sd*(W*0.452+1.1)],...rotZ(Math.PI/2));
        cyl("dark",0,0,0,0.85*scale,0.85*scale,L*0.72,6,[0.42,0.42,0.4,1],20,false);
        tfPop();
        /* spare track links bolted to the hull side */
        for (let i=0;i<3;i++)
          box("track",L*0.16+i*7.4*scale,13.6*scale,sd*(W*0.452+0.9),
            6.6*scale,7.6*scale,1.5,[0.72,0.7,0.66,1],14);
        /* fender stowage boxes + jerry can */
        box(camoMat,-L*0.02,18.8*scale,sd*(W/2-1),15*scale,4.6*scale,10.5*scale,body,26);
        box("dark",L*0.3,19.6*scale,sd*(W/2-1),6.4*scale,7.6*scale,4.6*scale,
          tint(darkHex,1.7),16);
      }
      /* driver hatch + periscopes, hull MG ball, horn */
      cyl(camoMat,L*0.3,22.8*scale,-W*0.2,6.4*scale,6.4*scale,1.8,11,body,20);
      for (let i=0;i<3;i++)
        box("dark",L*0.36,23.4*scale,-W*0.2+(i-1)*4.6*scale,3.4*scale,2.2*scale,3*scale,
          [0.2,0.28,0.34,1],10);
      sphere("dark",L*0.46,16.5*scale,W*0.18,3.6*scale,3.6*scale,3.6*scale,9,6,
        tint(darkHex,1.6),0,14);
      /* rear fuel drums */
      for (const sd of [-1,1]) {
        tfLocal([-L*0.55,17*scale,sd*W*0.22],...rotX(Math.PI/2));
        cyl(camoMat,0,0,0,5.2*scale,5.2*scale,11*scale,11,body,20);
        cyl("dark",0,0,0,5.5*scale,5.5*scale,1.4*scale,11,[0.4,0.4,0.38,1],16,false);
        tfPop();
      }
      /* shovel + jack block on the deck */
      tfLocal([-L*0.08,23.2*scale,W*0.3],...rotY(0.24));
      box("wood",0,0,0,17*scale,1.3,2.2*scale,[0.86,0.8,0.72,1],16);
      box("metal",10*scale,0,0,5*scale,1,5.4*scale,[0.66,0.68,0.68,1],12);
      tfPop();
      box("wood",-L*0.42,23.6*scale,-W*0.3,9*scale,5*scale,8*scale,[0.88,0.82,0.74,1],20);
    }
    /* team stripe on hull sides */
    for (const sd of [-1,1])
      box("plain",L*0.08,17*scale,sd*(W*0.445+0.7),L*0.4,4.6*scale,1.2,teamCol,20);
    tfPop();
    /* turret (own rotation, recoil offset) */
    const recoil = opts.recoilAt ? Math.max(0, 1-(performance.now()-opts.recoilAt)/260) : 0;
    const tt = tfAt(x, y, turretA, pitch, roll);
    tfPush([tt.o[0], tt.o[1]+20*scale+tossLift-fallSink, tt.o[2]], tt.x, tt.y, tt.z);
    const R = def.turretR*scale;
    const turretH = 13*scale;
    if (def.id==="tiger"||def.id==="panzer4"||def.id==="cromwell") {
      tapered(camoMat,-R*0.12,0,0,turretH,R*2.15,R*1.8,R*1.86,R*1.5,-R*0.06,0,body,42);
    } else {
      cyl(camoMat,-R*0.1,turretH/2,0,R*1.06,R*0.86,turretH,12,body,28);
    }
    box(camoMat,-R*0.95,turretH*0.52,0,R*0.62,turretH*0.72,R*1.25,body,38); /* bustle */
    /* mantlet + barrel + muzzle brake */
    const barrelLen = def.barrel*scale*(opts.boss?1.25:1);
    tfLocal([R*0.82-recoil*4,turretH*0.58,0],...rotZ(Math.PI/2));
    cyl(camoMat,0,0,0,R*0.42,R*0.34,9*scale,9,body,26);
    tfPop();
    tfLocal([R*0.8+barrelLen/2-recoil*5,turretH*0.58,0],...rotZ(Math.PI/2));
    cyl("dark",0,0,0,2.7*scale,2.1*scale,barrelLen,9,tint(darkHex,1.7),26);
    tfPop();
    tfLocal([R*0.8+barrelLen-5*scale-recoil*5,turretH*0.58,0],...rotZ(Math.PI/2));
    cyl("dark",0,0,0,3.9*scale,3.9*scale,8*scale,11,tint(darkHex,1.55),18);
    tfPop();
    if (detail) { /* thermal sleeve sections + fume extractor + brake slots */
      for (const f of [0.3,0.52]) {
        tfLocal([R*0.8+barrelLen*f-recoil*5,turretH*0.58,0],...rotZ(Math.PI/2));
        cyl(camoMat,0,0,0,3.15*scale,3.15*scale,barrelLen*0.17,11,body,20);
        tfPop();
      }
      tfLocal([R*0.8+barrelLen*0.72-recoil*5,turretH*0.58,0],...rotZ(Math.PI/2));
      cyl(camoMat,0,0,0,4.1*scale,4.1*scale,barrelLen*0.13,11,body,18);
      tfPop();
      for (const sd of [-1,1])
        box("dark",R*0.8+barrelLen-5*scale-recoil*5,turretH*0.58,sd*3.9*scale,
          5.4*scale,3.2*scale,1.1,[0.16,0.16,0.16,1],10);
      /* mantlet canvas cover */
      tfLocal([R*0.66-recoil*4,turretH*0.58,0],...rotZ(Math.PI/2));
      cyl("hay",0,0,0,R*0.5,R*0.44,5*scale,11,[0.72,0.7,0.6,1],18);
      tfPop();
    }
    if (detail) {
      /* cupola, hatches, MG, antenna, markings */
      cyl(camoMat,-R*0.28,turretH+2.6*scale,-R*0.3,R*0.34,R*0.3,5*scale,9,body,24);
      cyl("dark",-R*0.28,turretH+5.4*scale,-R*0.3,R*0.3,R*0.3,1.4,9,dark,20);
      cyl(camoMat,R*0.18,turretH+1.4*scale,R*0.42,R*0.3,R*0.3,2.6*scale,9,body,22);
      tfLocal([-R*0.28,turretH+8*scale,-R*0.3],...rotZ(Math.PI/2-0.1));
      cyl("dark",7*scale,0,0,1.1,0.8,17*scale,5,[0.16,0.16,0.16,1],12);
      tfPop();
      tfLocal([-R*1.05,turretH+13*scale,R*0.5],...rotZ(0.1));
      cyl("dark",0,0,0,0.45,0.25,27*scale,4,[0.12,0.12,0.12,1],8,false);
      tfPop();
      for (const sd of [-1,1]) {
        box("plain",-R*0.15,turretH*0.55,sd*(R*0.98+0.6),R*0.9,3.4*scale,1.1,teamCol,18);
        if (def.nation==="USA") {
          tfLocal([-R*0.15,turretH*0.55,sd*(R*0.98+1.4)],...rotX(Math.PI/2));
          cyl("plain",0,0,0,3.6*scale,3.6*scale,0.8,12,[0.96,0.96,0.94,1],10);
          tfPop();
        }
        /* smoke dischargers: angled tube cluster */
        for (let i=0;i<3;i++) {
          tfLocal([R*0.52,turretH*0.72,sd*(R*0.92+i*0.1)],...rotZ(-0.7));
          tfLocal([0,0,(i-1)*3.6*scale],...rotX(sd*0.24));
          cyl("dark",0,0,0,1.9*scale,1.9*scale,8.5*scale,8,tint(darkHex,1.7),12);
          tfPop(); tfPop();
        }
        /* turret side stowage + grab rails */
        box(camoMat,-R*0.62,turretH*0.34,sd*(R*0.96+1.6),R*0.72,5.4*scale,3.2,body,22);
        tfLocal([-R*0.1,turretH*0.88,sd*(R*0.9+1.2)],...rotZ(Math.PI/2));
        cyl("dark",0,0,0,0.7,0.7,R*1.1,5,[0.44,0.44,0.42,1],12,false);
        tfPop();
      }
      box("wood",-R*1.28,turretH*0.5,0,4*scale,8*scale,R*1.05,[0.88,0.82,0.74,1],22);
      /* rear turret basket frame + spare wheel */
      for (const sd of [-1,1])
        box("dark",-R*1.42,turretH*0.42,sd*R*0.58,1.4,9*scale,1.4,[0.4,0.4,0.38,1],10);
      box("dark",-R*1.42,turretH*0.16,0,1.4,1.4,R*1.2,[0.4,0.4,0.38,1],12);
      tfLocal([-R*1.5,turretH*0.55,0],...rotZ(Math.PI/2));
      cyl("dark",0,0,0,5.6*scale,5.6*scale,2.6*scale,12,tint(darkHex,1.8),14);
      cyl(camoMat,0,0,0,3.4*scale,3.4*scale,3*scale,11,body,12);
      tfPop();
      /* roof periscopes + hatch handles + MG ammo box */
      for (let i=0;i<3;i++)
        box("dark",R*0.34,turretH+1.8*scale,(i-1)*5*scale,3.6*scale,2.4*scale,3.2*scale,
          [0.2,0.28,0.34,1],10);
      box("dark",-R*0.28,turretH+6.6*scale,-R*0.3,7*scale,1,1.4,[0.4,0.4,0.38,1],10);
      box("dark",-R*0.52,turretH+6.4*scale,-R*0.3+5.4*scale,7.6*scale,4.6*scale,4.4*scale,
        tint(darkHex,1.65),14);
    }
    if (opts.boss && !opts.dead) {
      box("glow",-L*0.52,16*scale,0,3,10*scale,16*scale,[1,0.42,0.16,0.9],16);
    }
    tfPop();
    /* damage smoke / fire handled via particles; shield ring */
    if (opts.shield && !opts.dead)
      ringFlat("glow",x,baseY+3,y,L*0.66,L*0.72,[0.55,0.8,1,0.55],30);
    if (opts.carrying && !opts.dead)
      box("plain",x,baseY+44*scale,y,13,10,13,[1,0.82,0.3,1],16);
  }
  function buildTruck(tr, desert) {
    const baseY=elevationAt(tr.x,tr.y);
    disc("soft",tr.x,baseY+0.7,tr.y,38,[0,0,0,0.3],16);
    const t=tfAt(tr.x,tr.y,tr.angle);
    tfPush(t.o,t.x,t.y,t.z);
    box("camo",8,17,0,34,20,26,[0.85,0.88,0.8,1],38);            /* cab */
    box("dark",24,21,0,3,11,22,[0.2,0.26,0.34,1],20);            /* windscreen */
    box("wood",-20,19,0,42,22,28,[0.82,0.8,0.72,1],38);          /* canvas bed */
    box("dark",0,6,0,76,7,24,[0.3,0.3,0.3,1],30);
    for (const wx of [24,-24]) for (const sd of [-1,1]) {
      tfLocal([wx,7,sd*13.5],...rotX(Math.PI/2));
      cyl("dark",0,0,0,7.4,7.4,3,9,[0.22,0.22,0.22,1],16);
      tfPop();
    }
    tfPop();
  }
  function buildStructure(st, desert) {
    const cx=st.x+st.w/2, cy=st.y+st.h/2, base=terrainHeight(cx,cy,desert)-1;
    const teamCol=parseColor(TEAM_COLORS[st.team]||"#888");
    if (st.hp<=0) { buildRubble(st,desert); return; }
    if (st.kind==="command") {
      box(desert?"sandstone":"stone",cx,base+26,cy,st.w,54,st.h,[1,1,1,1],54);
      roofPrism(cx,base+54,cy,st.w,st.h,20,desert?"sandstonePlain":"roof",[1,1,1,1],true);
      box("plain",cx,base+44,cy+st.h/2+1,26,10,1.4,teamCol,18);
      cyl("metal",cx+st.w*0.32,base+84,cy,1.6,0.8,42,5,[0.4,0.4,0.4,1],12,false);
    } else if (st.kind==="depot") {
      box("metal",cx,base+19,cy,st.w,40,st.h,[0.96,0.92,0.86,1],48);
      roofPrism(cx,base+40,cy,st.w,st.h,13,"rust",[0.92,0.88,0.84,1],true);
      box("plain",cx,base+30,cy+st.h/2+1,20,8,1.4,teamCol,16);
      for (let i=0;i<3;i++) box("wood",cx-st.w/2+12+i*18,base+7,cy+st.h/2+8,13,14,13,[0.9,0.86,0.8,1],24);
    } else if (st.kind==="radar") {
      tapered("concrete",cx,cy,base,base+34,st.w,st.h,st.w*0.6,st.h*0.6,0,0,[0.94,0.94,0.94,1],40);
      const a=performance.now()/2400;
      tfPush([cx,base+52,cy],[Math.cos(a),0.5,Math.sin(a)],[0,1,0],[-Math.sin(a),0,Math.cos(a)]);
      sphere("metal",0,0,0,26,7,26,10,4,[0.9,0.92,0.94,1],0,40);
      box("plain",0,4,0,3,9,3,teamCol,12);
      tfPop();
      cyl("metal",cx,base+42,cy,3,3,18,6,[0.5,0.5,0.5,1],16);
    } else if (st.kind==="bunker") {
      buildObstacle({x:st.x,y:st.y,w:st.w,h:st.h,kind:"bunker"},7,desert);
      box("plain",cx,base+40,cy,16,5,2,teamCol,14);
    } else if (st.kind==="fence") {
      const horiz=st.w>=st.h, len=horiz?st.w:st.h, n=Math.max(2,Math.round(len/26));
      for (let i=0;i<n;i++){
        const t=(i+0.5)/n-0.5;
        const x=cx+(horiz?t*st.w:0), y=cy+(horiz?0:t*st.h);
        tapered("concrete",x,y,base,base+14,17,17,6,6,0,0,[0.9,0.9,0.9,1],28);
      }
      tfPush([cx,base+16,cy],horiz?[1,0,0]:[0,0,1],[0,1,0],horiz?[0,0,1]:[-1,0,0]);
      box("metal",0,0,0,len,2.4,2,[0.55,0.55,0.52,1],30);
      tfPop();
    }
  }
  function buildDynamic(now) {
    const desert=CURMAP.id==="desert";
    SET={_dyn:true};
    for (const name of Object.keys(M)) SET[name]=dynBuilders[name]||(dynBuilders[name]=new Builder(true));
    for (const name of Object.keys(SET)) if (name!=="_dyn") SET[name].reset();
    TF={o:[0,0,0],x:[1,0,0],y:[0,1,0],z:[0,0,1]};
    const p=G.player;
    /* zones / shrink / extract rings */
    ZONES.forEach((z,i)=>{
      const st=G.zoneState[i];
      const col=st&&st.owner?parseColor(TEAM_COLORS[st.owner]):[0.95,0.92,0.82,1];
      ringFlat("glow",z.x,elevationAt(z.x,z.y)+1.4,z.y,z.r-5,z.r,[col[0],col[1],col[2],0.5],44);
      cyl("plain",z.x,elevationAt(z.x,z.y)+26,z.y,2,2,52,6,[col[0],col[1],col[2],0.9],12,false);
      box("plain",z.x+9,elevationAt(z.x,z.y)+46,z.y,19,11,1.4,[col[0],col[1],col[2],0.95],14);
    });
    if (G.mode==="lts")
      ringFlat("glow",G.shrink.cx,2,G.shrink.cy,Math.max(10,G.shrink.r-6),G.shrink.r,[1,0.36,0.24,0.55],56);
    if (G.mode==="heist") for (const t of ["blue","red"]) {
      const ex=extractFor(t), col=parseColor(TEAM_COLORS[t]);
      ringFlat("glow",ex.x,elevationAt(ex.x,ex.y)+1.4,ex.y,88,95,[col[0],col[1],col[2],0.5],40);
    }
    /* scorch + track marks */
    for (const sc of G.scorch)
      disc("soft",sc.x,elevationAt(sc.x,sc.y)+0.9,sc.y,sc.r,[0.08,0.07,0.06,0.5],16);
    for (const m of G.trackMarks) {
      const a=m.angle, fx=Math.cos(a), fy=Math.sin(a), rx=-fy, ry=fx;
      const scrub=m.scrub||0, halfW=5+scrub*3.2;
      const alpha=Math.min(0.55,(0.3+scrub*0.3)*m.life);
      for (const sd of [-1,1]) {
        const x=m.x+rx*sd*16, y=m.y+ry*sd*16;
        tfPush([x,elevationAt(x,y)+0.8,y],[fx,0,fy],[0,1,0],[rx,0,ry]);
        quad("soft",[-13,0,-halfW],[13,0,-halfW],[13,0,halfW],[-13,0,halfW],[0.1,0.09,0.07,alpha]);
        quad("soft",[-13,0.15,-halfW*0.42],[13,0.15,-halfW*0.42],[13,0.15,halfW*0.42],[-13,0.15,halfW*0.42],
          [0.07,0.06,0.05,alpha*0.85]);
        tfPop();
      }
    }
    /* kits, crates, barrels, mines, drops */
    for (const k of G.kits) {
      /* repair station: pad, glowing ring, light beam, crate with
         green crosses, tools, beacon, floating +HP cross */
      const by=elevationAt(k.x,k.y);
      const pulse=0.5+0.5*Math.sin(now/380+k.x);
      disc("plain",k.x,by+0.9,k.y,25,[0.8,0.84,0.78,1],20);
      ringFlat("glow",k.x,by+1.4,k.y,23,27,[0.45,0.95,0.38,0.55+0.3*pulse],28);
      const wave=((now/1100)+(k.x%97)/97)%1;
      ringFlat("glow",k.x,by+1.6,k.y,27+wave*22,30+wave*22,[0.5,0.95,0.4,0.4*(1-wave)],28);
      cyl("glow",k.x,by+52,k.y,8,12,104,10,[0.45,0.95,0.42,0.13+0.05*pulse],30,false);
      const bob=Math.sin(now/460+k.x)*1.6;
      box("plain",k.x,by+10+bob,k.y,21,16,21,[0.93,0.95,0.91,1],22);
      box("plain",k.x,by+19+bob,k.y,23,3,23,[0.32,0.74,0.26,1],20);
      const crossC=[0.26,0.78,0.24,1];
      box("plain",k.x,by+20.8+bob,k.y,15,1.6,5,crossC,14);       /* top cross */
      box("plain",k.x,by+20.8+bob,k.y,5,1.6,15,crossC,14);
      for (const sd of [-1,1]) {                                  /* side crosses */
        box("plain",k.x,by+10+bob,k.y+sd*10.9,11,3.8,0.9,crossC,12);
        box("plain",k.x,by+10+bob,k.y+sd*10.9,3.8,11,0.9,crossC,12);
        box("plain",k.x+sd*10.9,by+10+bob,k.y,0.9,3.8,11,crossC,12);
        box("plain",k.x+sd*10.9,by+10+bob,k.y,0.9,11,3.8,crossC,12);
      }
      /* tools beside the crate: wrench, canister, spare track link */
      tfPush([k.x+17,by+3,k.y+12],[0.8,0,0.6],[0,1,0],[-0.6,0,0.8]);
      box("metal",0,0,0,15,2,3.4,[0.72,0.74,0.76,1],14);
      cyl("metal",8,0,0,3.4,3.4,2.2,7,[0.78,0.8,0.82,1],12);
      tfPop();
      cyl("rust",k.x-17,by+7,k.y+11,5,5,14,8,[0.72,0.66,0.56,1],18);
      box("dark",k.x-15,by+3,k.y-13,14,5,7,[0.36,0.35,0.33,1],16);
      /* beacon pole with pulsing green light */
      cyl("metal",k.x+19,by+17,k.y-15,1.3,1.3,34,6,[0.5,0.52,0.54,1],12,false);
      sphere("glow",k.x+19,by+37,k.y-15,3.4+1.3*pulse,3.4+1.3*pulse,3.4+1.3*pulse,7,4,[0.5,1,0.45,0.9],0,10);
      /* floating +HP cross */
      const fy=by+62+Math.sin(now/400+k.x)*4.5;
      box("glow",k.x,fy,k.y,23,7.5,7.5,[0.45,0.98,0.4,0.85],14);
      box("glow",k.x,fy,k.y,7.5,23,7.5,[0.45,0.98,0.4,0.85],14);
      box("glow",k.x,fy,k.y,8,8,8,[0.9,1,0.88,0.9],12);
    }
    for (const r of G.kitRespawns || []) {
      /* respawn ghost: faint ring + progress segments + dim cross */
      const by=elevationAt(r.x,r.y);
      const prog=clamp(1-(r.at-now)/Math.max(1,(r.at-(r.from||r.at-14000))),0,1);
      ringFlat("glow",r.x,by+1.3,r.y,22,25,[0.45,0.9,0.38,0.22],26);
      for (let i=0;i<12;i++) {
        if (i/12>prog) break;
        const a=i/12*Math.PI*2;
        box("glow",r.x+Math.cos(a)*27,by+2.4,r.y+Math.sin(a)*27,4.4,2.6,4.4,[0.5,0.98,0.42,0.8],10);
      }
      box("glow",r.x,by+16,r.y,15,5,5,[0.45,0.9,0.4,0.32],12);
      box("glow",r.x,by+16,r.y,5,15,5,[0.45,0.9,0.4,0.32],12);
    }
    for (const cr of G.crates) {
      if (cr.state==="carried") continue;
      const by=elevationAt(cr.x,cr.y);
      box("wood",cr.x,by+9,cr.y,21,18,21,[1,0.9,0.62,1],24);
      box("plain",cr.x,by+19,cr.y,22,3,22,[1,0.8,0.28,1],20);
      ringFlat("glow",cr.x,by+1.2,cr.y,19,23,[1,0.82,0.3,0.6],24);
    }
    for (const b of G.barrels) {
      if (b.dead) continue;
      const by=elevationAt(b.x,b.y);
      cyl("rust",b.x,by+11,b.y,8.6,8.6,22,10,[1.05,0.72,0.5,1],24);
      cyl("plain",b.x,by+16,b.y,8.9,8.9,4,10,[0.85,0.36,0.2,1],20,false);
    }
    for (const m of G.mines) {
      const friendly=mineFriendly(m);
      const distP=p?dist2(m.x,m.y,p.x,p.y):0;
      if (!friendly && distP>MINE_SPOT_R) continue; /* unspotted hostile mine stays hidden */
      const by=elevationAt(m.x,m.y);
      const age=now-(m.at||now);
      const lift=age<360?Math.sin(age/360*Math.PI)*3.2:0;      /* deploy settle bounce */
      const settle=0.82+0.18*Math.min(1,age/320);
      const arming=now<(m.armAt||0);
      const seedA=(m.seed||0)*1.7;
      tfPush([m.x,by,m.y],[Math.cos(seedA),0,Math.sin(seedA)],[0,1,0],[-Math.sin(seedA),0,Math.cos(seedA)]);
      /* dirt mound + buried edge */
      disc("dirt",0,0.7,0,15.5*settle,desert?[0.78,0.66,0.48,1]:[0.5,0.44,0.34,1],14);
      ringFlat("dirt",0,1.1,0,11*settle,15*settle,desert?[0.7,0.58,0.42,1]:[0.44,0.38,0.3,1],14);
      /* disc body + pressure plate + cross grooves + bolts */
      cyl("dark",0,2.6*settle+lift,0,10.5*settle,9.2*settle,5.2*settle,12,[0.34,0.37,0.3,1],20);
      cyl("metal",0,5.6*settle+lift,0,6.4*settle,6.4*settle,1.9*settle,12,[0.46,0.48,0.42,1],16);
      box("dark",0,6.7*settle+lift,0,11*settle,0.9,2.2*settle,[0.2,0.21,0.19,1],12);
      box("dark",0,6.7*settle+lift,0,2.2*settle,0.9,11*settle,[0.2,0.21,0.19,1],12);
      for (let i=0;i<4;i++) {
        const a=i/4*Math.PI*2+0.78;
        cyl("metal",Math.cos(a)*8.6*settle,5.4*settle+lift,Math.sin(a)*8.6*settle,
          1.15*settle,1.15*settle,1.6*settle,6,[0.62,0.64,0.6,1],10);
      }
      /* warning stripe + team ring (green friendly / red hostile) */
      cyl("plain",0,3.4*settle+lift,0,10.7*settle,10.7*settle,1.5*settle,12,
        friendly?[0.85,0.88,0.8,1]:[0.82,0.3,0.22,1],18,false);
      ringFlat("glow",0,1.5,0,12.6*settle,14.2*settle,
        friendly?[0.45,0.95,0.4,0.75]:[1,0.32,0.22,0.8],20);
      /* LED: fast amber while arming, slow team pulse once armed */
      const ledOn=arming?Math.sin(now/68+(m.seed||0)*9)>0:Math.sin(now/620+(m.seed||0)*9)>0.25;
      if (ledOn) {
        const lc=arming?[1,0.72,0.25,0.95]:friendly?[0.5,1,0.45,0.95]:[1,0.3,0.2,0.95];
        sphere("glow",4.6*settle,7.6*settle+lift,0,1.9,1.9,1.9,6,3,lc,0,10);
      }
      tfPop();
      /* proximity warning ring for hostile mines */
      if (!friendly && distP<195) {
        const wp2=0.5+0.5*Math.sin(now/150);
        ringFlat("glow",m.x,by+1.7,m.y,17+wp2*5,20+wp2*5,[1,0.3,0.2,0.55+0.35*wp2],22);
      }
    }
    for (const d of G.supplyDrops) {
      const by=elevationAt(d.x,d.y);
      box("wood",d.x,by+12,d.y,24,22,24,[0.95,0.9,0.8,1],26);
      sphere("plain",d.x,by+40,d.y,25,9,25,10,4,[0.92,0.55,0.26,1],0,34);
      ringFlat("glow",d.x,by+1.2,d.y,24,29,[1,0.7,0.3,0.6],26);
    }
    for (const st of G.structures) buildStructure(st,desert);
    for (const tr of G.trucks) if (tr.hp>0) buildTruck(tr,desert);
    /* tanks */
    const skin=SKINS.find((s)=>s.id===profile.skin)||SKINS[0];
    for (const b of G.bots) {
      if (b.hp<=0 && !b.boss) {
        /* burning wreck stays briefly via dead tank render */
        if (b.respawnIn>3.4 || b.falling) buildTank(b.def,b.team,b.x,b.y,b.hull,b.turret,
          {dead:true,scale:b.scale||1,color:b.color,detail:!!b.falling,ent:b});
        continue;
      }
      if (b.hp<=0) continue;
      const distP=p?dist2(b.x,b.y,p.x,p.y):0;
      buildTank(b.def,b.team,b.x,b.y,b.hull,b.turret,{
        scale:b.scale||(b.boss?2.25:1), boss:!!b.boss, color:b.color,
        recoilAt:b.recoilAt, shield:now<b.protectUntil, carrying:b.carrying,
        detail:distP<760, ent:b,
      });
      if (b.hp<b.maxHp*0.45 && qualityLevel()>0) {
        const by=elevationAt(b.x,b.y);
        billboard("smoke",b.x,by+44*(b.scale||1),b.y,21,[0.16,0.15,0.14,0.62],now/900+b.x);
        if (b.hp<b.maxHp*0.22)
          billboard("flash",b.x,by+34*(b.scale||1),b.y,15+Math.sin(now/90+b.x)*3,[1,0.62,0.3,0.85],now/300);
      }
    }
    if (p && !p.dead) {
      buildTank(G.tank,G.team,p.x,p.y,p.hull,p.turret,{
        bodyColor:skin.color, darkColor:skin.dark, recoilAt:p.recoilAt,
        shield:now<p.protectUntil, carrying:G.playerCarrying, detail:true, ent:p,
      });
    } else if (p && p.dead) {
      buildTank(G.tank,G.team,p.x,p.y,p.hull,p.turret,{dead:true,detail:true,ent:p});
    }
    /* targeted enemy outline (reference-style red silhouette) */
    outlineTarget=null;
    if (G.lockTarget && p && !p.dead) {
      const b=G.bots.find((x)=>x.id===G.lockTarget.id && x.hp>0);
      if (b && !mpAllyView(b)) outlineTarget=b;
    }
    /* smoke clouds: quality-gated billboards (shell + grenade) */
    for (const sm of G.smokes) {
      if (sm.until <= now) continue;
      const rr = smokeRadius(sm, now);
      const remain = (sm.until - now) / 1000;
      const alpha = clamp(remain / 1.8, 0, 1) * 0.52;
      const n = qualityLevel() >= 2 ? 9 : qualityLevel() === 1 ? 6 : 4;
      const gy = elevationAt(sm.x, sm.y);
      for (let i = 0; i < n; i++) {
        const a = hash(i * 3.3, sm.x * 0.01) * Math.PI * 2 + now / 9000;
        const off = (i === 0 ? 0 : rr * (0.24 + hash(i, sm.y * 0.01) * 0.42));
        const bx2 = sm.x + Math.cos(a) * off + (now / 90 % 26);
        const by2 = sm.y + Math.sin(a) * off * 0.82;
        billboard("smoke", bx2, gy + 26 + (i % 3) * 22, by2, rr * 0.52,
          [0.82, 0.83, 0.8, alpha], a + now / 7000);
      }
      billboard("smoke", sm.x, gy + 62, sm.y, rr * 0.44, [0.88, 0.88, 0.85, alpha * 0.8], now / 8000);
    }
    /* smoke grenades in flight + landing marker */
    for (const gr of G.grenades || []) {
      const gy = elevationAt(gr.x, gr.y);
      sphere("dark", gr.x, gy + (gr.z || 36), gr.y, 4.2, 4.2, 4.2, 8, 6, [0.3,0.32,0.28,1], 0, 12);
      billboard("flash", gr.x, gy + (gr.z || 36), gr.y, 7, [0.9,0.92,0.88,0.55], now / 120);
      ringFlat("glow", gr.tx, elevationAt(gr.tx, gr.ty) + 1.6, gr.ty, 13, 17,
        [1,1,1,0.55], 26);
    }
    /* broken-track smoke + repair progress ring */
    for (const e of [p, ...G.bots]) {
      if (!e || e.hp <= 0 || e.dead || !e.trackBroken) continue;
      const gy = elevationAt(e.x, e.y);
      if (qualityLevel() > 0)
        billboard("smoke", e.x, gy + 20, e.y, 15, [0.2,0.18,0.16,0.55], now / 700 + e.x);
      if (e.repairing) {
        const prog = clamp(e.repairT / TAC.repairSecs, 0, 1);
        ringFlat("glow", e.x, gy + 1.8, e.y, 40, 44, [0.55,0.9,0.35,0.35], 36);
        const dots = Math.max(1, Math.round(prog * 16));
        for (let i = 0; i < dots; i++) {
          const a = -Math.PI / 2 + i / 16 * Math.PI * 2;
          sphere("glow", e.x + Math.cos(a) * 42, gy + 4, e.y + Math.sin(a) * 42,
            3.2, 3.2, 3.2, 7, 5, [0.62,0.95,0.4,0.95], 0, 10);
        }
      }
    }
    /* shells: tracer + glow */
    for (const sh of G.shells) {
      const z=sh.z||27, sp=Math.hypot(sh.vx,sh.vy)||1;
      const trailLen = sh.ammo==="special" ? 52 : 34;
      const bx=sh.x-sh.vx/sp*trailLen, by=sh.y-sh.vy/sp*trailLen;
      const col=sh.ammo==="special"?[0.72,0.55,1,0.98]:sh.track?[1,0.45,0.2,0.97]:
        sh.ammo==="he"?[1,0.55,0.25,0.95]:sh.ammo==="smoke"?[0.85,0.87,0.85,0.8]:[1,0.86,0.5,0.95];
      const bd=B("glow");
      const P1=[bx,z,by],P2=[sh.x,z,sh.y];
      const side=vnorm(vcross(camFwd,vsub(P2,P1)));
      const w=sh.ammo==="special"?2.7:sh.track?2.1:1.7;
      const Q=(P,s)=>[P[0]+side[0]*w*s,P[1]+side[1]*w*s,P[2]+side[2]*w*s];
      const A=Q(P1,-1),Bp=Q(P1,1),C=Q(P2,1),D=Q(P2,-1);
      const sv=(P,u,v,c)=>bd.vert(P[0],P[1],P[2],0,1,0,u,v,c,camRight,0);
      const tail=[col[0],col[1],col[2],0];
      sv(A,0,0,tail);sv(C,1,1,col);sv(Bp,0,1,tail);
      sv(A,0,0,tail);sv(D,1,0,col);sv(C,1,1,col);
      billboard("flash",sh.x,z,sh.y,sh.ammo==="special"?10:6.5,col,now/60);
    }
    /* particles */
    for (const pt of G.particles) {
      if (pt.delay && pt.life<pt.delay) continue;
      const frac=clamp(pt.life/(pt.maxLife||1),0,1);
      const c=parseColor(pt.color||"#fff");
      const grow=pt.kind==="smoke"||pt.kind==="dust"||pt.kind==="exhaust"?1+frac*2.1:1+frac*0.5;
      const size=(pt.size||5)*grow*(pt.kind==="spark"||pt.kind==="fire"?0.55:0.85);
      const alpha=c[3]*(pt.kind==="fire"||pt.kind==="spark"?1-frac*frac:Math.sin(Math.min(1,frac)*Math.PI)*0.85+0.15*(1-frac));
      const mat=pt.kind==="fire"||pt.kind==="spark"?"flash"
        :(pt.kind==="smoke"||pt.kind==="exhaust"||pt.kind==="dust")?"smoke":"soft";
      billboard(mat,pt.x,(pt.z||14)+elevationAt(pt.x,pt.y)*0.4,pt.y,size,
        [c[0],c[1],c[2],alpha],(pt.x+pt.y)*0.13+frac*1.4);
    }
    /* muzzle / blast flashes (+ point light for the shader) */
    flashLight = null;
    for (const fl of G.flashes) {
      const age=(now-fl.at)/220;
      if (age<0||age>1) continue;
      const size=(fl.kind==="blast"?44:25)*(fl.scale||1)*(0.55+age*0.95);
      const fy=(fl.z||28)+elevationAt(fl.x,fl.y)*0.5;
      billboard("flash",fl.x,fy,fl.y,size,
        [1,0.9,0.72,(1-age)*0.95],fl.angle+age*0.7);
      billboard("glow",fl.x,fy,fl.y,size*1.9,
        [1,0.72,0.4,(1-age)*0.4],fl.angle);
      const inten=(fl.kind==="blast"?3.4:1.9)*(fl.scale||1)*(1-age)*(1-age);
      if (!flashLight || inten>flashLight[3])
        flashLight=[fl.x,fy,fl.y,inten];
    }
    for (const sw of G.shockwaves) {
      const age=(now-sw.at)/900;
      if (age<0||age>1) continue;
      const r=20+age*(sw.big?190:110);
      ringFlat("glow",sw.x,elevationAt(sw.x,sw.y)+3,sw.y,r-7,r,[1,0.82,0.58,(1-age)*0.5],40);
    }
    /* artillery markers */
    for (const a of G.artillery) {
      const remain=Math.max(0,(a.at-now)/1000);
      ringFlat("glow",a.x,elevationAt(a.x,a.y)+1.6,a.y,a.r-5,a.r,[1,0.3,0.2,0.65],36);
      billboard("flash",a.x,elevationAt(a.x,a.y)+26,a.y,9,[1,0.4,0.25,0.8],now/200);
    }
    /* birds circling high over the battlefield */
    if (qualityLevel()>0 && G.weather!=="sandstorm") {
      for (let i=0;i<7;i++){
        const a=now/26000+i*0.9, rad=520+hash(i,4)*420;
        const bx=1200+Math.cos(a)*rad, by=800+Math.sin(a)*rad*0.72;
        const bz=430+hash(i,8)*150+Math.sin(now/1400+i*2)*9;
        const flap=Math.sin(now/130+i*1.7)*5.5;
        const hd=a+Math.PI/2, fx=Math.cos(hd), fz=Math.sin(hd);
        const rx=-fz, rz=fx, col=[0.16,0.16,0.18,0.85];
        const bd2=B("plain");
        const wing=(sd)=>{
          const tip=[bx+rx*sd*9,bz+flap*0.7,by+rz*sd*9];
          const nose=[bx+fx*5,bz,by+fz*5], tail=[bx-fx*6,bz,by-fz*6];
          bd2.vert(nose[0],nose[1],nose[2],0,1,0,0,0,col,camRight,0);
          bd2.vert(tip[0],tip[1],tip[2],0,1,0,1,0,col,camRight,0);
          bd2.vert(tail[0],tail[1],tail[2],0,1,0,0.5,1,col,camRight,0);
        };
        wing(-1); wing(1);
      }
    }
    /* drifting dust motes near the camera */
    if (qualityLevel()>0 && p) {
      const nM=qualityLevel()>=2?44:24;
      for (let i=0;i<nM;i++){
        const hx=hash(i,17), hy=hash(i,23), hz=hash(i,31);
        const mx=p.x+((hx*640+now*0.012*(0.6+hy))%640)-320;
        const my=p.y+((hy*640+now*0.007)%640)-320;
        const mz=elevationAt(mx,my)+8+hz*52+Math.sin(now/900+i)*4;
        billboard("soft",mx,mz,my,1.5+hz*2.2,[1,0.94,0.8,0.16+hz*0.14],0);
      }
    }
    SET=null;
  }
  let dynBuilders={}, outlineTarget=null, flashLight=null;

  /* ---------- camera + render ---------- */
  let camInit=false, smoothPos=null, smoothTarget=null;
  function updateCamera(now, dt) {
    const p=G.player, W=G.size.w, H=G.size.h;
    const elev=(settings.viewAngle*Math.PI)/180;
    const f={x:Math.cos(G.chaseAngle),y:Math.sin(G.chaseAngle)};
    const r={x:-f.y,y:f.x};
    const mobile=W<640;
    let back=mobile?196:158;
    let height=back*Math.tan(elev)*0.54+14;
    const shoulder=mobile?18:30;
    /* pull in / raise if the camera would sit inside a building */
    for (let i=0;i<5;i++){
      const cx=p.x-f.x*back+r.x*shoulder, cy=p.y-f.y*back+r.y*shoulder;
      let blocked=false;
      for (let oi=0;oi<OBSTACLES.length;oi++){
        if (G.destroyedObstacles.has(oi)) continue;
        const o=OBSTACLES[oi];
        if (!SOLID_KINDS.has(o.kind)) continue;
        if ((OBSTACLE_HEIGHT[o.kind]||30)+elevationAt(o.x+o.w/2,o.y+o.h/2)<height) continue;
        if (cx>o.x-16&&cx<o.x+o.w+16&&cy>o.y-16&&cy<o.y+o.h+16){blocked=true;break;}
      }
      if (!blocked) break;
      back*=0.78; height+=34;
    }
    const groundY=Math.max(elevationAt(p.x,p.y), -12); /* never sink into the crater */
    const wantPos=[p.x-f.x*back+r.x*shoulder, groundY+height, p.y-f.y*back+r.y*shoulder];
    const lookAhead=mobile?188:224;
    const wantTarget=[p.x+f.x*lookAhead, groundY+13, p.y+f.y*lookAhead];
    if (!camInit||!smoothPos){ smoothPos=wantPos.slice(); smoothTarget=wantTarget.slice(); camInit=true; }
    const k=1-Math.exp(-dt*7.5), k2=1-Math.exp(-dt*9);
    for (let i=0;i<3;i++){
      smoothPos[i]+=(wantPos[i]-smoothPos[i])*k;
      smoothTarget[i]+=(wantTarget[i]-smoothTarget[i])*k2;
    }
    const shakeAmp=REDUCED_MOTION?p.shake*0.25:p.shake;
    camPos=[smoothPos[0]+(Math.random()-0.5)*shakeAmp*0.7,
            smoothPos[1]+(Math.random()-0.5)*shakeAmp*0.5,
            smoothPos[2]+(Math.random()-0.5)*shakeAmp*0.7];
    camTarget=smoothTarget.slice();
    camFwd=vnorm(vsub(camTarget,camPos));
    camRight=vnorm(vcross(camFwd,[0,1,0]));
    camUp=vcross(camRight,camFwd);
    const fov=(mobile?62:55)*Math.PI/180;
    const proj=m4persp(fov,W/H,4,7200);
    const view=m4look(camPos,camTarget,[0,1,0]);
    viewProj=m4mul(proj,view);
    /* keep legacy camera fields for mouse aim / audio */
    const pitch=Math.atan2(height-20,back+lookAhead);
    G.cam={x:camPos[0],y:camPos[2],z:camPos[1]-groundY,angle:G.chaseAngle,
      pitch:Math.max(0.18,pitch),focal:(H/2)/Math.tan(fov/2)};
  }
  function project(x, y, z) {
    if (!viewProj) return null;
    const v=[x,z,y,1], o=[0,0,0,0];
    for (let rI=0;rI<4;rI++) o[rI]=viewProj[rI]*v[0]+viewProj[4+rI]*v[1]+viewProj[8+rI]*v[2]+viewProj[12+rI]*v[3];
    if (o[3]<=1) return null;
    return { x:(o[0]/o[3]*0.5+0.5)*G.size.w, y:(0.5-o[1]/o[3]*0.5)*G.size.h,
      depth:o[3], scale:G.cam.focal/o[3] };
  }
  function bindAttribs(buf) {
    gl.bindBuffer(gl.ARRAY_BUFFER,buf);
    gl.enableVertexAttribArray(0); gl.enableVertexAttribArray(1);
    gl.enableVertexAttribArray(2); gl.enableVertexAttribArray(3);
    gl.enableVertexAttribArray(4);
    const B4=STRIDE*4;
    gl.vertexAttribPointer(0,3,gl.FLOAT,false,B4,0);
    gl.vertexAttribPointer(1,3,gl.FLOAT,false,B4,12);
    gl.vertexAttribPointer(2,2,gl.FLOAT,false,B4,24);
    gl.vertexAttribPointer(3,4,gl.FLOAT,false,B4,32);
    gl.vertexAttribPointer(4,4,gl.FLOAT,false,B4,48);
  }
  function ensurePost(cw, ch) {
    if (postFBO && postW===cw && postH===ch) return postOk;
    if (postFBO) { gl.deleteFramebuffer(postFBO); gl.deleteTexture(postTex);
      gl.deleteRenderbuffer(postDepth); postFBO=null; }
    postW=cw; postH=ch; postOk=false;
    postTex=gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D,postTex);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,cw,ch,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    postDepth=gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER,postDepth);
    gl.renderbufferStorage(gl.RENDERBUFFER,gl.DEPTH_COMPONENT16,cw,ch);
    postFBO=gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER,postFBO);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,postTex,0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.RENDERBUFFER,postDepth);
    postOk=gl.checkFramebufferStatus(gl.FRAMEBUFFER)===gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    return postOk;
  }
  function drawMesh(matName, buf, count, env, shadowPass) {
    if (!count) return;
    const mat=M[matName];
    if (shadowPass) {
      if (!mat.cast) return;
      bindAttribs(buf);
      gl.drawArrays(gl.TRIANGLES,0,count);
      return;
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D,mat.tex);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D,mat.norm);
    gl.uniform1f(uni.uAlphaTest,mat.alphaTest);
    gl.uniform1f(uni.uUnlit,mat.unlit);
    gl.uniform1f(uni.uSpec,mat.spec);
    gl.uniform1f(uni.uEmissive,mat.emissive);
    gl.uniform1f(uni.uFogScale,mat.fogScale);
    gl.uniform1f(uni.uWater,mat.water);
    gl.uniform1f(uni.uBump,mat.bump);
    gl.uniform1f(uni.uRough,mat.rough);
    gl.uniform1f(uni.uLeaf,mat.leaf);
    gl.uniform1f(uni.uSkyMode,mat.skyMode);
    gl.uniform1f(uni.uSway,REDUCED_MOTION?0:mat.sway);
    if (mat.transparent) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, mat.additive?gl.ONE:gl.ONE_MINUS_SRC_ALPHA);
      if (!mat.depthWrite) gl.depthMask(false);
    } else {
      gl.disable(gl.BLEND); gl.depthMask(true);
    }
    bindAttribs(buf);
    gl.drawArrays(gl.TRIANGLES,0,count);
    gl.depthMask(true);
  }
  function uploadDynamic() {
    const meshes=[];
    for (const name of Object.keys(dynBuilders)) {
      const b=dynBuilders[name];
      if (!b.count()) continue;
      if (!dynBuffers[name]) dynBuffers[name]=gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER,dynBuffers[name]);
      gl.bufferData(gl.ARRAY_BUFFER,b.data.subarray(0,b.n),gl.DYNAMIC_DRAW);
      meshes.push({mat:name,buf:dynBuffers[name],count:b.count()});
    }
    return meshes;
  }
  function draw(now) {
    if (!initGL()) return false;
    const p=G.player;
    if (!p) return false;
    const dt=lastNow?clamp((now-lastNow)/1000,0.001,0.1):0.016;
    lastNow=now; frameNo++;
    const QL=qualityLevel();
    const wantShadow=QL===2?2048:QL===1?1024:0;
    ensureProgram(wantShadow);
    const dpr=qualityDpr();
    const cw=Math.round(G.size.w*dpr), ch=Math.round(G.size.h*dpr);
    if (glCanvas.width!==cw||glCanvas.height!==ch){ glCanvas.width=cw; glCanvas.height=ch; }
    /* rebuild static scene when map / destruction state changes */
    const key=CURMAP.id+"|"+settings.quality+"|"+[...G.destroyedObstacles].join(",")+"|"+[...G.destroyedTrees].join(",");
    if (key!==staticKey){ staticKey=key; buildStatic(); }
    updateCamera(now,dt);
    buildDynamic(now);
    const dynMeshes=uploadDynamic();
    const desert=CURMAP.id==="desert";
    const weather=G.weather;
    /* linear-light environment: sun + sky/ground hemisphere + haze */
    const env = weather==="sandstorm" ? { fog:[0.62,0.5,0.36], near:120, far:1150, sun:[0.98,0.84,0.64], sky:[0.48,0.44,0.38], gnd:[0.42,0.34,0.24], cloud:0.2, exp:1.0, heat:0 }
      : weather==="fog" ? { fog:[0.56,0.62,0.68], near:200, far:1450, sun:[0.72,0.78,0.84], sky:[0.4,0.48,0.56], gnd:[0.32,0.3,0.26], cloud:0.85, exp:0.98, heat:0 }
      : weather==="rain" ? { fog:[0.4,0.48,0.54], near:420, far:2200, sun:[0.62,0.7,0.8], sky:[0.3,0.4,0.5], gnd:[0.24,0.24,0.2], cloud:1, exp:0.96, heat:0 }
      : weather==="dust" ? { fog:[0.66,0.56,0.42], near:320, far:1900, sun:[1.3,1.14,0.9], sky:[0.34,0.42,0.52], gnd:[0.42,0.34,0.24], cloud:0.4, exp:1.03, heat:0.5 }
      : desert ? { fog:[0.62,0.52,0.4], near:920, far:3400, sun:[1.5,1.34,1.08], sky:[0.18,0.34,0.56], gnd:[0.46,0.36,0.24], cloud:0.5, exp:1.0, heat:1 }
      : { fog:[0.5,0.58,0.66], near:840, far:3300, sun:[1.44,1.32,1.12], sky:[0.16,0.32,0.54], gnd:[0.36,0.3,0.22], cloud:0.68, exp:0.99, heat:0 };
    /* shadow pass (every frame High, alternate frames Auto-medium) */
    let lightMVP=m4ident();
    const doShadow=shadowFBO&&shadowSize>0&&(QL===2||frameNo%2===0);
    if (shadowFBO&&shadowSize>0) {
      const focus=[p.x+elevationAt(p.x,p.y)*0,0,p.y];
      const centre=[p.x,0,p.y];
      const eye=[centre[0]+SUN_DIR[0]*1500,SUN_DIR[1]*1500,centre[2]+SUN_DIR[2]*1500];
      const lv=m4look(eye,centre,[0,1,0]);
      const lp=m4ortho(-540,540,-540,540,200,3200);
      lightMVP=m4mul(lp,lv);
      if (doShadow) {
        gl.bindFramebuffer(gl.FRAMEBUFFER,shadowFBO);
        gl.viewport(0,0,shadowSize,shadowSize);
        gl.enable(gl.DEPTH_TEST); gl.depthMask(true);
        gl.clear(gl.DEPTH_BUFFER_BIT);
        gl.useProgram(depthProg);
        gl.uniformMatrix4fv(dUni.mvp,false,lightMVP);
        gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(2.2,4);
        for (const m of staticMeshes) drawMesh(m.mat,m.buf,m.count,env,true);
        for (const m of dynMeshes) drawMesh(m.mat,m.buf,m.count,env,true);
        gl.disable(gl.POLYGON_OFFSET_FILL);
        gl.bindFramebuffer(gl.FRAMEBUFFER,null);
      }
    }
    /* main pass (into post FBO on medium/high, direct on low) */
    const usePost=QL>=1 && ensurePost(cw,ch);
    if (usePost) gl.bindFramebuffer(gl.FRAMEBUFFER,postFBO);
    gl.viewport(0,0,cw,ch);
    const cc=env.fog.map((v)=>Math.pow(Math.min(1,v*env.exp),0.4545)*(usePost?0.55:1));
    gl.clearColor(cc[0],cc[1],cc[2],1);
    gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true);
    gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK);
    gl.useProgram(prog);
    gl.uniformMatrix4fv(uni.uMVP,false,viewProj);
    gl.uniformMatrix4fv(uni.uLightMVP,false,lightMVP);
    gl.uniform1i(uni.uTex,0); gl.uniform1i(uni.uShadow,1); gl.uniform1i(uni.uNorm,2);
    gl.activeTexture(gl.TEXTURE1);
    if (shadowTex) gl.bindTexture(gl.TEXTURE_2D,shadowTex);
    gl.uniform3fv(uni.uCam,camPos);
    gl.uniform3fv(uni.uSunDir,SUN_DIR);
    gl.uniform3fv(uni.uSunCol,env.sun);
    gl.uniform3fv(uni.uSkyCol,env.sky);
    gl.uniform3fv(uni.uGroundCol,env.gnd);
    gl.uniform3fv(uni.uFogCol,env.fog);
    gl.uniform1f(uni.uFogNear,env.near);
    gl.uniform1f(uni.uFogFar,env.far);
    gl.uniform1f(uni.uShadowOn,shadowFBO&&shadowSize>0?1:0);
    gl.uniform1f(uni.uTime,now/1000);
    gl.uniform2f(uni.uRes,cw,ch);
    gl.uniform1f(uni.uGrade,settings.filmGrain?1:0.55);
    gl.uniform1f(uni.uLinearOut,usePost?1:0);
    gl.uniform1f(uni.uCloudAmt,env.cloud);
    if (flashLight) {
      gl.uniform4f(uni.uFlash,1,0.62,0.3,flashLight[3]);
      gl.uniform3f(uni.uFlashPos,flashLight[0],flashLight[1],flashLight[2]);
    } else gl.uniform4f(uni.uFlash,0,0,0,0);
    const order=(m)=>M[m.mat].transparent?2:(m.mat==="sky"?0:1);
    const all=staticMeshes.concat(dynMeshes).sort((a,b)=>order(a)-order(b));
    for (const m of all) {
      if (m.mat==="foliage"||m.mat==="frond"||m.mat==="scrub"||m.mat==="grassCard"||m.mat==="sky")
        gl.disable(gl.CULL_FACE);
      else gl.enable(gl.CULL_FACE);
      drawMesh(m.mat,m.buf,m.count,env,false);
    }
    gl.enable(gl.CULL_FACE);
    /* red outline: inverted-hull pass over the locked enemy */
    if (outlineTarget) {
      const b=outlineTarget;
      SET={_dyn:true};
      for (const name of Object.keys(M)) SET[name]=new Builder(true);
      buildTank(b.def,b.team,b.x,b.y,b.hull,b.turret,{scale:(b.scale||1)*1.05,detail:false,color:"#ff2a1e",ent:b});
      const parts=["camo","camoDesert","track","dark","plain","wood","rust"]
        .map((n)=>SET[n]).filter((x)=>x&&x.count());
      SET=null;
      let total=0; for (const part of parts) total+=part.n;
      if (total>0) {
        const merged=new Float32Array(total);
        let off=0;
        for (const part of parts){ merged.set(part.data.subarray(0,part.n),off); off+=part.n; }
        for (let i=0;i<merged.length;i+=STRIDE){
          merged[i+8]=1; merged[i+9]=0.13; merged[i+10]=0.09; merged[i+11]=1;
        }
        gl.cullFace(gl.FRONT);
        gl.disable(gl.BLEND); gl.depthMask(true);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D,M.plain.tex);
        gl.uniform1f(uni.uAlphaTest,0); gl.uniform1f(uni.uUnlit,1);
        gl.uniform1f(uni.uSpec,0); gl.uniform1f(uni.uEmissive,0.55);
        gl.uniform1f(uni.uFogScale,0.3); gl.uniform1f(uni.uWater,0);
        gl.uniform1f(uni.uBump,0); gl.uniform1f(uni.uLeaf,0);
        gl.uniform1f(uni.uSkyMode,0); gl.uniform1f(uni.uSway,0);
        if (!dynBuffers._outline) dynBuffers._outline=gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER,dynBuffers._outline);
        gl.bufferData(gl.ARRAY_BUFFER,merged,gl.DYNAMIC_DRAW);
        bindAttribs(dynBuffers._outline);
        gl.drawArrays(gl.TRIANGLES,0,total/STRIDE);
        gl.cullFace(gl.BACK);
      }
    }
    gl.disable(gl.BLEND);
    if (usePost) {
      gl.bindFramebuffer(gl.FRAMEBUFFER,null);
      gl.viewport(0,0,cw,ch);
      gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE);
      gl.useProgram(postProg);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D,postTex);
      gl.uniform1i(postUni.uTex,0);
      gl.uniform2f(postUni.uRes,cw,ch);
      gl.uniform1f(postUni.uTime,now/1000);
      gl.uniform1f(postUni.uGrade,settings.filmGrain?1:0.55);
      gl.uniform1f(postUni.uHeat,REDUCED_MOTION?0:env.heat*(QL>=2?1:0.55));
      gl.uniform1f(postUni.uExposure,env.exp);
      gl.bindBuffer(gl.ARRAY_BUFFER,postBuf);
      gl.enableVertexAttribArray(0);
      gl.disableVertexAttribArray(1); gl.disableVertexAttribArray(2);
      gl.disableVertexAttribArray(3); gl.disableVertexAttribArray(4);
      gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);
      gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
      gl.enable(gl.DEPTH_TEST);
    }
    return true;
  }
  return {
    draw, project,
    get ok(){ return ok; },
    get failed(){ return failed; },
    stats: () => ({ ok, failed, shadowSize,
      staticMeshes: staticMeshes.length,
      staticVerts: staticMeshes.reduce((a,m)=>a+m.count,0),
      dynVerts: Object.values(dynBuilders).reduce((a,b)=>a+b.count(),0),
      camPos: camPos.map((v)=>Math.round(v)) }),
    resetCamera: () => { camInit=false; smoothPos=null; },
  };
})();


function drawBattle2D(now) {
  const g = ctx, p = G.player;
  if (!p) return;
  const dpr = qualityDpr();
  const QL = qualityLevel();
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const W = G.size.w, H = G.size.h;
  const elev = (settings.viewAngle * Math.PI) / 180;
  const pitch = Math.max(0.2, elev - 0.24);
  const backDist = W < 640 ? 235 : 215;
  const camH = backDist * Math.tan(elev);
  const f = { x: Math.cos(G.chaseAngle), y: Math.sin(G.chaseAngle) };
  const r = { x: -f.y, y: f.x };
  const camX = p.x - f.x * backDist, camY = p.y - f.y * backDist;
  const focal = Math.max(H * 0.74, W * 0.52);
  G.cam = { x: camX, y: camY, z: camH, angle: G.chaseAngle, pitch, focal };
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const shakeAmp = REDUCED_MOTION ? p.shake * 0.25 : p.shake;
  const shakeX = (Math.random() - 0.5) * shakeAmp;
  const shakeY = (Math.random() - 0.5) * shakeAmp;
  const horizonY = H / 2 - Math.tan(pitch) * focal + shakeY;
  const toCam = (pt) => {
    const dx = pt[0] - camX, dy = pt[1] - camY;
    const along = dx * f.x + dy * f.y;
    const side = dx * r.x + dy * r.y;
    return { x: side, y: along * sp + (pt[2] - camH) * cp, z: along * cp - (pt[2] - camH) * sp };
  };
  const project = (pt) => {
    const c = toCam(pt);
    if (c.z < 24) return null;
    return { x: W / 2 + (c.x / c.z) * focal + shakeX, y: H / 2 - (c.y / c.z) * focal + shakeY, depth: c.z, scale: focal / c.z };
  };
  const depthOf = (x, y, z) => toCam([x, y, z || 0]).z;
  const poly3 = (pts, fill, stroke) => {
    let cam = pts.map(toCam);
    const clipped = [];
    for (let i = 0; i < cam.length; i++) {
      const a = cam[i], b = cam[(i + 1) % cam.length];
      if (a.z >= 24) clipped.push(a);
      if ((a.z >= 24) !== (b.z >= 24)) {
        const t = (24 - a.z) / (b.z - a.z);
        clipped.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: 24 });
      }
    }
    cam = clipped;
    if (cam.length < 3) return;
    let minZ = Infinity, sumZ = 0;
    for (const c of cam) { if (c.z < minZ) minZ = c.z; sumZ += c.z; }
    const fogDepth = minZ + (sumZ / cam.length - minZ) * 0.45;
    g.beginPath();
    cam.forEach((c, i) => {
      const sx = W / 2 + (c.x / c.z) * focal + shakeX;
      const sy = H / 2 - (c.y / c.z) * focal + shakeY;
      if (i === 0) g.moveTo(sx, sy); else g.lineTo(sx, sy);
    });
    g.closePath();
    g.fillStyle = fogged(fill, fogDepth, FOG); g.fill();
    if (stroke) { g.strokeStyle = fogged(stroke, fogDepth, FOG); g.lineWidth = 1.4; g.stroke(); }
  };
  const line3 = (a, b, color, widthWorld) => {
    const pa = project(a), pb = project(b);
    if (!pa || !pb) return;
    g.strokeStyle = fogged(color, (pa.depth + pb.depth) / 2, FOG);
    g.lineWidth = Math.max(1, widthWorld * ((pa.scale + pb.scale) / 2));
    g.lineCap = "round";
    g.beginPath(); g.moveTo(pa.x, pa.y); g.lineTo(pb.x, pb.y); g.stroke();
  };
  const circle3 = (x, y, z, radiusWorld, fill) => {
    const pr = project([x, y, z]);
    if (!pr) return;
    g.fillStyle = fogged(fill, pr.depth, FOG);
    g.beginPath(); g.arc(pr.x, pr.y, Math.max(1, radiusWorld * pr.scale), 0, Math.PI * 2); g.fill();
  };
  const ring3 = (x, y, z, radiusWorld, stroke, width) => {
    const pts = [];
    for (let k = 0; k < 36; k++) {
      const a = (k / 36) * Math.PI * 2;
      const pr = project([x + Math.cos(a) * radiusWorld, y + Math.sin(a) * radiusWorld, z]);
      if (pr) pts.push(pr);
    }
    if (pts.length < 3) return;
    g.strokeStyle = fogged(stroke, depthOf(x, y, z), FOG); g.lineWidth = width || 3;
    g.beginPath();
    pts.forEach((pr, i) => (i === 0 ? g.moveTo(pr.x, pr.y) : g.lineTo(pr.x, pr.y)));
    g.closePath(); g.stroke();
  };
  const DESERT = CURMAP.id === "desert";
  /* atmospheric perspective: per-map haze the whole scene melts into */
  const FOG = G.weather === "sandstorm" ? { r:206, g:168, b:112, near:140, far:1150, max:0.82, key:"storm" }
    : G.weather === "fog" ? { r:203, g:209, b:198, near:220, far:1400, max:0.8, key:"fog" }
    : G.weather === "rain" ? { r:158, g:174, b:180, near:420, far:2100, max:0.55, key:"rain" }
    : G.weather === "dust" ? { r:216, g:186, b:140, near:320, far:1750, max:0.62, key:"dust" }
    : DESERT ? { r:240, g:222, b:182, near:760, far:2900, max:0.52, key:"desert" }
    : { r:228, g:218, b:190, near:680, far:2700, max:0.5, key:"normandy" };
  const groundEllipse = (x, y, rx, ry, fill, rot) => {
    const pts = [];
    const ca = Math.cos(rot || 0), sa = Math.sin(rot || 0);
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      const ex = Math.cos(a) * rx, ey = Math.sin(a) * ry;
      pts.push([x + ex * ca - ey * sa, y + ex * sa + ey * ca, 0.55]);
    }
    poly3(pts, fill);
  };
  /* sky: late-afternoon light, sun in the west-northwest (hotter in the desert) */
  const SUN_AZ = -2.25;
  const sky = g.createLinearGradient(0, 0, 0, Math.max(1, horizonY));
  if (G.weather === "sandstorm") { sky.addColorStop(0, "#8a6a42"); sky.addColorStop(0.6, "#b28a58"); sky.addColorStop(1, "#d9b47e"); }
  else if (G.weather === "fog") { sky.addColorStop(0, "#aeb6b0"); sky.addColorStop(0.75, "#c9cec2"); sky.addColorStop(1, "#dde0d2"); }
  else if (G.weather === "rain") { sky.addColorStop(0, "#4e6376"); sky.addColorStop(0.65, "#7e94a4"); sky.addColorStop(1, "#aeb4a8"); }
  else if (G.weather === "dust") { sky.addColorStop(0, "#a8895e"); sky.addColorStop(0.65, "#c8ab7c"); sky.addColorStop(1, "#e0c69c"); }
  else if (DESERT) { sky.addColorStop(0, "#3f7fb8"); sky.addColorStop(0.38, "#7fb2d4"); sky.addColorStop(0.68, "#cfd9c2"); sky.addColorStop(0.88, "#f0dcab"); sky.addColorStop(1, "#f8e3ac"); }
  else { sky.addColorStop(0, "#4a83b4"); sky.addColorStop(0.4, "#84aec9"); sky.addColorStop(0.68, "#c3cfb4"); sky.addColorStop(0.88, "#ecd9ac"); sky.addColorStop(1, "#f4dfae"); }
  g.fillStyle = sky;
  g.fillRect(0, 0, W, H);
  /* sun disc + warm glow, placed by true bearing */
  const sunRel = angleDiff(G.chaseAngle, SUN_AZ);
  const sunX = W / 2 + Math.tan(clamp(sunRel, -1.25, 1.25)) * focal;
  const sunY = Math.max(26, horizonY - H * 0.3);
  if (G.weather !== "fog" && G.weather !== "rain") {
    const glowR = Math.max(W, H) * 0.62;
    const sunGrad = g.createRadialGradient(sunX, sunY, 6, sunX, sunY, glowR);
    sunGrad.addColorStop(0, G.weather === "dust" || G.weather === "sandstorm" ? "rgba(255,205,140,0.55)" : "rgba(255,238,190,0.8)");
    sunGrad.addColorStop(0.25, "rgba(255,224,165,0.32)");
    sunGrad.addColorStop(1, "rgba(255,224,165,0)");
    g.fillStyle = sunGrad;
    g.fillRect(0, 0, W, Math.max(0, horizonY + 30));
    if (Math.abs(sunRel) < 1.15) {
      if (QL === 2 && G.weather === "clear" && !REDUCED_MOTION) {
        /* soft light shafts fanning from the sun */
        g.save();
        g.globalCompositeOperation = "lighter";
        for (let i = 0; i < 7; i++) {
          const ang = 0.5 + i * 0.34 + Math.sin(now / 9000 + i) * 0.02;
          const len = Math.max(W, H) * 0.85;
          const spread = 0.045 + (i % 3) * 0.02;
          const grad = g.createLinearGradient(sunX, sunY,
            sunX + Math.cos(ang) * len, sunY + Math.sin(ang) * len);
          grad.addColorStop(0, "rgba(255,232,178,0.10)");
          grad.addColorStop(1, "rgba(255,232,178,0)");
          g.fillStyle = grad;
          g.beginPath();
          g.moveTo(sunX, sunY);
          g.lineTo(sunX + Math.cos(ang - spread) * len, sunY + Math.sin(ang - spread) * len);
          g.lineTo(sunX + Math.cos(ang + spread) * len, sunY + Math.sin(ang + spread) * len);
          g.closePath(); g.fill();
        }
        g.restore();
      }
      const halo = g.createRadialGradient(sunX, sunY, 18, sunX, sunY, 120);
      halo.addColorStop(0, "rgba(255,246,210,0.85)");
      halo.addColorStop(0.35, "rgba(255,236,186,0.38)");
      halo.addColorStop(1, "rgba(255,236,186,0)");
      g.fillStyle = halo;
      g.beginPath(); g.arc(sunX, sunY, 120, 0, Math.PI * 2); g.fill();
      g.fillStyle = "rgba(255,252,232,0.98)";
      g.beginPath(); g.arc(sunX, sunY, 20, 0, Math.PI * 2); g.fill();
    }
  }
  /* layered drifting clouds (two depths, parallax with heading) */
  const cloudLayers = QL === 0 ? [1] : [0, 1];
  for (const layer of cloudLayers) {
    const n = layer === 0 ? 6 : 8;
    const drift = now * (layer === 0 ? 0.0035 : 0.0075);
    for (let i = 0; i < n; i++) {
      const span = W + 460;
      const cx = (((i * 389 + layer * 173 + drift - G.chaseAngle * (layer === 0 ? 150 : 300)) % span) + span) % span - 230;
      const cy = (layer === 0 ? 26 : 58) + ((i * 53 + layer * 29) % 3) * 40;
      if (cy > horizonY - 20) continue;
      const sc = layer === 0 ? 0.75 : 1.25;
      const shadeC = G.weather === "rain" ? "rgba(96,110,122,0.72)"
        : G.weather === "fog" ? "rgba(205,210,202,0.55)"
        : G.weather === "dust" || G.weather === "sandstorm" ? "rgba(196,168,128,0.6)" : "rgba(255,252,244,0.9)";
      const under = G.weather === "clear" ? "rgba(168,184,198,0.6)" : shadeC;
      const litTop = G.weather === "clear" ? "rgba(255,244,214,0.95)" : shadeC;
      g.fillStyle = under; /* cool shaded belly, flatter base */
      g.beginPath();
      g.ellipse(cx, cy + 10 * sc, 76 * sc, 14 * sc, 0, 0, Math.PI * 2);
      g.ellipse(cx + 48 * sc, cy + 13 * sc, 50 * sc, 11 * sc, 0, 0, Math.PI * 2);
      g.ellipse(cx - 52 * sc, cy + 12 * sc, 42 * sc, 10 * sc, 0, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = shadeC;
      g.beginPath();
      g.ellipse(cx - 34 * sc, cy + 2 * sc, 46 * sc, 17 * sc, 0, 0, Math.PI * 2);
      g.ellipse(cx + 6 * sc, cy - 7 * sc, 58 * sc, 22 * sc, 0, 0, Math.PI * 2);
      g.ellipse(cx + 50 * sc, cy + 3 * sc, 42 * sc, 15 * sc, 0, 0, Math.PI * 2);
      g.ellipse(cx - 6 * sc, cy - 16 * sc, 34 * sc, 15 * sc, 0, 0, Math.PI * 2);
      g.fill();
      if (QL === 2 && G.weather === "clear") { /* sun-kissed crowns */
        g.fillStyle = litTop;
        g.beginPath();
        g.ellipse(cx - 2 * sc, cy - 18 * sc, 30 * sc, 10 * sc, -0.12, 0, Math.PI * 2);
        g.ellipse(cx + 40 * sc, cy - 6 * sc, 24 * sc, 8 * sc, -0.1, 0, Math.PI * 2);
        g.fill();
      }
    }
  }
  /* occasional bird flock crossing the sky */
  if (G.weather === "clear" && QL > 0) {
    const cycle = (now % 34000) / 34000;
    if (cycle < 0.24 && horizonY > 90) {
      const bx = -80 + (cycle / 0.24) * (W + 160);
      const by = horizonY * 0.34 + Math.sin(now / 900) * 12;
      g.strokeStyle = "rgba(38,42,46,0.75)"; g.lineWidth = 1.8; g.lineCap = "round";
      for (let i = 0; i < 7; i++) {
        const ox = -Math.abs(i - 3) * 17, oy = Math.abs(i - 3) * 8;
        const flap = Math.sin(now / 130 + i * 1.3) * 4.5;
        g.beginPath();
        g.moveTo(bx + ox - 7, by + oy + flap);
        g.quadraticCurveTo(bx + ox, by + oy - 3, bx + ox + 7, by + oy + flap);
        g.stroke();
      }
    }
  }
  /* distant ridge silhouette (bocage + spire, or desert mountains), then haze */
  if (horizonY > 30) {
    const par = -G.chaseAngle * 90;
    if (DESERT) {
      /* far dune ridge */
      g.fillStyle = G.weather === "sandstorm" ? "rgba(168,132,88,0.85)" : "rgba(216,178,116,0.9)";
      g.beginPath(); g.moveTo(0, horizonY + 2);
      for (let x = 0; x <= W; x += 52) {
        const hgt = 10 + 13 * (0.5 + 0.5 * Math.sin((x + par * 0.6) * 0.006 + 1.2));
        g.lineTo(x, horizonY - hgt);
      }
      g.lineTo(W, horizonY + 2); g.closePath(); g.fill();
      /* jagged rocky mountains */
      g.fillStyle = G.weather === "sandstorm" ? "rgba(122,92,64,0.9)" : "rgba(128,96,72,0.92)";
      g.beginPath(); g.moveTo(0, horizonY + 2);
      for (let x = 0; x <= W; x += 38) {
        const peak = 16 + 34 * Math.abs(Math.sin((x + par) * 0.0085)) + 12 * Math.sin((x + par) * 0.031);
        g.lineTo(x, horizonY - Math.max(8, peak));
      }
      g.lineTo(W, horizonY + 2); g.closePath(); g.fill();
      g.fillStyle = "rgba(96,70,52,0.55)";
      g.beginPath(); g.moveTo(0, horizonY + 2);
      for (let x = 0; x <= W; x += 38) {
        const peak = 10 + 22 * Math.abs(Math.sin((x + par + 90) * 0.0085 + 0.7));
        g.lineTo(x, horizonY - Math.max(5, peak));
      }
      g.lineTo(W, horizonY + 2); g.closePath(); g.fill();
      if (QL > 0 && G.weather !== "sandstorm") { /* flat-top mesas with strata bands */
        for (let i = 0; i < 3; i++) {
          const span = W + 700;
          const mx = (((i * 613 + par * 0.35) % span) + span) % span - 350;
          const mw = 230 + i * 70, mh = 40 + i * 13;
          g.fillStyle = "rgba(146,108,76,0.66)";
          g.beginPath();
          g.moveTo(mx, horizonY + 2); g.lineTo(mx + mw * 0.16, horizonY - mh);
          g.lineTo(mx + mw * 0.84, horizonY - mh); g.lineTo(mx + mw, horizonY + 2);
          g.closePath(); g.fill();
          g.strokeStyle = "rgba(110,80,54,0.55)"; g.lineWidth = 2;
          for (let b = 1; b <= 2; b++) {
            const by = horizonY - mh + b * mh * 0.3;
            g.beginPath();
            g.moveTo(mx + mw * (0.16 - b * 0.045), by);
            g.lineTo(mx + mw * (0.84 + b * 0.045), by);
            g.stroke();
          }
          g.fillStyle = "rgba(238,214,170,0.5)";
          g.fillRect(mx + mw * 0.16, horizonY - mh - 2.5, mw * 0.68, 3);
        }
      }
    } else {
    /* far blue-green hills, then the near bocage tree line */
    g.fillStyle = G.weather === "fog" ? "rgba(158,166,170,0.75)" : "rgba(124,138,132,0.72)";
    g.beginPath(); g.moveTo(0, horizonY + 2);
    for (let x = 0; x <= W; x += 54) {
      const hgt = 22 + 20 * (0.5 + 0.5 * Math.sin((x + par * 0.45) * 0.005 + 2.1));
      g.lineTo(x, horizonY - hgt);
    }
    g.lineTo(W, horizonY + 2); g.closePath(); g.fill();
    g.fillStyle = G.weather === "fog" ? "rgba(150,158,160,0.85)" : "rgba(92,102,78,0.9)";
    g.beginPath();
    g.moveTo(0, horizonY + 2);
    for (let x = 0; x <= W; x += 34) {
      const hgt = 8 + 10 * (0.5 + 0.5 * Math.sin((x + par) * 0.011)) + 5 * Math.sin((x + par) * 0.037);
      g.lineTo(x, horizonY - hgt);
    }
    g.lineTo(W, horizonY + 2); g.closePath(); g.fill();
    if (QL > 0) { /* tree crowns along the bocage line */
      g.fillStyle = G.weather === "fog" ? "rgba(140,150,152,0.8)" : "rgba(84,96,68,0.9)";
      for (let x = 8; x <= W; x += 58) {
        const hgt = 12 + 8 * (0.5 + 0.5 * Math.sin((x + par) * 0.013 + 1));
        g.beginPath(); g.arc(x, horizonY - hgt, 9 + (x % 3) * 2.4, 0, Math.PI * 2); g.fill();
      }
    }
    const spireX = (((W * 0.68 + par * 0.6) % (W + 240)) + W + 240) % (W + 240) - 120;
    g.fillStyle = "rgba(70,76,64,0.92)";
    g.fillRect(spireX - 13, horizonY - 26, 26, 28);
    g.beginPath();
    g.moveTo(spireX - 6, horizonY - 26); g.lineTo(spireX, horizonY - 58); g.lineTo(spireX + 6, horizonY - 26);
    g.closePath(); g.fill();
    g.fillStyle = "rgba(255,214,140,0.85)";
    g.fillRect(spireX - 2.5, horizonY - 20, 5, 8);
    }
    const haze = g.createLinearGradient(0, horizonY - 56, 0, horizonY + 46);
    haze.addColorStop(0, "rgba(238,230,205,0)");
    haze.addColorStop(0.55, G.weather === "fog" ? "rgba(216,220,208,0.75)" : "rgba(242,226,188,0.42)");
    haze.addColorStop(1, "rgba(242,226,188,0)");
    g.fillStyle = haze;
    g.fillRect(0, horizonY - 56, W, 102);
  }
  g.fillStyle = DESERT ? (G.weather === "sandstorm" ? "#b28a58" : "#d9b47e")
    : G.weather === "rain" ? "#62664c" : G.weather === "dust" ? "#7a7444" : "#767a54";
  g.fillRect(0, Math.max(0, horizonY), W, H);

  const groundItems = [], items = [];
  const viewDist = G.weather === "sandstorm" ? 980 : G.weather === "fog" ? 1250 : G.weather === "rain" ? 1850 : G.weather === "dust" ? 1550 : 2500;
  const pushGround = (x, y, draw) => {
    const d = depthOf(x, y, 0);
    if (d > -160 && d < viewDist + 300) groundItems.push({ depth: d, draw });
  };
  const occludesPlayer = (cx, cy, r, hgt) => {
    if (!hgt || hgt < 30 || p.dead) return false;
    const vx = p.x - camX, vy = p.y - camY;
    const len2 = vx * vx + vy * vy || 1;
    const t = ((cx - camX) * vx + (cy - camY) * vy) / len2;
    if (t < 0.1 || t > 0.95) return false;
    const px = camX + vx * t, py = camY + vy * t;
    return Math.hypot(cx - px, cy - py) < r;
  };
  const pushItem = (x, y, z, draw, opts) => {
    opts = opts || {};
    const d = opts.depth != null ? opts.depth
      : depthOf(opts.depthX != null ? opts.depthX : x, opts.depthY != null ? opts.depthY : y, z);
    if (d <= -160 || d >= viewDist + 400) return;
    if (opts.fadeR && occludesPlayer(x, y, opts.fadeR, opts.fadeH)) {
      items.push({ depth: d, draw: () => { g.globalAlpha = 0.32; draw(); g.globalAlpha = 1; } });
    } else {
      items.push({ depth: d, draw });
    }
  };
  /* ground: sea/beach/fields (Normandy) or sand/dunes/rock (desert), then roads */
  if (!DESERT) {
  for (let sx0 = 0; sx0 < WORLD.w; sx0 += 300) {
    pushGround(sx0 + 150, 90, () => {
      poly3([[sx0,0,0],[sx0+300,0,0],[sx0+300,188,0],[sx0,188,0]], "#2e5a74");
      poly3([[sx0,64,0.2],[sx0+300,64,0.2],[sx0+300,188,0.2],[sx0,188,0.2]], "#386e8a");
      poly3([[sx0,118,0.3],[sx0+300,118,0.3],[sx0+300,188,0.3],[sx0,188,0.3]], "#45829c");
      poly3([[sx0,156,0.4],[sx0+300,156,0.4],[sx0+300,188,0.4],[sx0,188,0.4]], "#5796ac");
      if (QL > 0) {
        for (let i = 0; i < 7; i++) {
          const wx = sx0 + ((i * 97 + Math.sin(now / 1600 + i + sx0) * 22) % 260);
          const wy = 22 + ((i * 53 + sx0) % 148);
          line3([wx, wy, 0.5], [wx + 30 + (i % 4) * 13, wy, 0.5], "rgba(224,242,248,0.42)", 2.2);
        }
        if (QL === 2 && G.weather === "clear") /* sun glint path on the water */
          for (let i = 0; i < 6; i++) {
            const gx = sx0 + 30 + hash2(sx0, i * 3.3 + Math.floor(now / 700)) * 240;
            const gy = 30 + hash2(i * 7.7, sx0) * 140;
            line3([gx, gy, 0.55], [gx + 13, gy, 0.55], "rgba(255,240,196,0.75)", 2.4);
          }
      }
    });
  }
  pushGround(1200, 260, () => {
    poly3([[0,188,0],[WORLD.w,188,0],[WORLD.w,338,0],[0,338,0]], "#dcc794");
    poly3([[0,188,0.25],[WORLD.w,188,0.25],[WORLD.w,238,0.25],[0,238,0.25]], "#bfa878"); /* wet band */
    /* animated surf edge */
    for (let band = 0; band < 3; band++) {
      const fy = 186 + band * 17 + Math.sin(now / 850 + band * 1.7) * 6;
      const pts = [];
      for (let x = 0; x <= WORLD.w; x += 160) pts.push([x, fy + Math.sin(now / 700 + x * 0.004 + band) * 4.5, 0.5]);
      for (let i = 0; i < pts.length - 1; i++) {
        line3(pts[i], pts[i + 1], "rgba(248,252,250," + (0.85 - band * 0.24) + ")", 5 - band);
      }
    }
    if (QL > 0) for (let i = 0; i < 18; i++) {
      const rx = (i * 263) % WORLD.w, ry = 252 + (i * 47) % 74;
      line3([rx, ry, 0.4], [rx + 52, ry + 5, 0.4], "rgba(176,152,104,0.5)", 2.4);
    }
    if (QL > 0) { /* wet-sand sheen + pebble speckle + dune grass */
      poly3([[0,196,0.45],[WORLD.w,196,0.45],[WORLD.w,224,0.45],[0,224,0.45]], "rgba(214,226,228,0.28)");
      for (let i = 0; i < 42; i++) {
        const px = hash2(i * 3.1, 44) * WORLD.w, py = 238 + hash2(9, i * 5.7) * 92;
        circle3(px, py, 1.2, 2.6 + hash2(i, 2) * 3.4, i % 3 ? "rgba(150,132,102,0.65)" : "rgba(110,102,92,0.65)");
      }
      if (QL === 2) for (let i = 0; i < 30; i++) {
        const gx = hash2(i * 7.3, 81) * WORLD.w, gy = 306 + hash2(3, i * 4.9) * 28;
        line3([gx, gy, 0], [gx - 3, gy, 10], "#7d8a52", 1.7);
        line3([gx, gy, 0], [gx + 3, gy, 12], "#8a9458", 1.7);
      }
    }
  });
  const fieldColors = ["#7c7e56","#71754e","#86845e","#8a8660","#686c4a","#94906a","#767a54","#82805c"];
  for (let gy = 338; gy < WORLD.h; gy += 190) {
    for (let gx = 0; gx < WORLD.w; gx += 260) {
      const ci = Math.abs((gx * 7 + gy * 13) >> 4) % fieldColors.length;
      const col = fieldColors[ci];
      pushGround(gx + 130, gy + 95, () => {
        poly3([[gx,gy,0],[gx+260,gy,0],[gx+260,gy+190,0],[gx,gy+190,0]], ci === 5 ? "#77684a" : col);
        if (QL > 0) { /* mottled grass / earth variation inside the field */
          for (let i = 0; i < 4; i++) {
            const mx = gx + 34 + hash2(gx + i * 17, gy) * 192;
            const my = gy + 26 + hash2(gy, gx + i * 23) * 138;
            groundEllipse(mx, my, 34 + hash2(i, gx) * 46, 18 + hash2(gy, i) * 22,
              i % 2 ? "rgba(52,66,34,0.2)" : "rgba(168,158,102,0.17)", hash2(gx, gy + i) * 3);
          }
        }
        if (QL > 0 && ci % 3 === 0) { /* ploughed furrows */
          for (let fx = gx + 18; fx < gx + 250; fx += 26) {
            line3([fx, gy + 6, 0.35], [fx, gy + 184, 0.35], "rgba(52,46,30,0.28)", 4.5);
          }
        }
        if (QL > 0 && ci % 4 === 1) { /* crop rows */
          for (let fy = gy + 16; fy < gy + 182; fy += 22) {
            line3([gx + 8, fy, 0.35], [gx + 252, fy, 0.35], "rgba(240,230,170,0.16)", 5);
          }
        }
        poly3([[gx,gy,0.3],[gx+260,gy,0.3],[gx+260,gy+7,0.3],[gx,gy+7,0.3]], "rgba(44,54,30,0.5)");
        if (QL > 0 && (ci + ((gy / 190) | 0)) % 2 === 0) { /* stone wall along the field edge */
          for (let hx = gx + 12; hx < gx + 252; hx += 30) {
            box(hx - 13, gy - 3, 26, 7, 9, "#a8a49a", "#8c887e", "#6e6a60", { course: 3 });
          }
        }
      });
    }
  }
  } else {
    const sandColors = ["#dcb87e","#e3c189","#d4ae72","#e8c992","#d9b47e","#cfa96e","#e0ba80","#d6b078"];
    for (let gy = 0; gy < WORLD.h; gy += 190) {
      for (let gx = 0; gx < WORLD.w; gx += 260) {
        const ci = Math.abs((gx * 7 + gy * 13) >> 4) % sandColors.length;
        const rocky = gy < 620 && gx > 650 && gx < 1750;
        const col = rocky ? ["#c2a071","#b89468","#c9a878"][ci % 3] : sandColors[ci];
        pushGround(gx + 130, gy + 95, () => {
          poly3([[gx,gy,0],[gx+260,gy,0],[gx+260,gy+190,0],[gx,gy+190,0]], col);
          if (QL > 0) { /* bleached / shadowed sand mottling + pebble speckle */
            for (let i = 0; i < 3; i++) {
              const mx = gx + 36 + hash2(gx + i * 19, gy + 4) * 188;
              const my = gy + 28 + hash2(gy + 8, gx + i * 29) * 134;
              groundEllipse(mx, my, 40 + hash2(i + 2, gx) * 52, 16 + hash2(gy, i + 5) * 20,
                i % 2 ? "rgba(246,226,178,0.22)" : "rgba(186,148,96,0.2)", hash2(gx + i, gy) * 3);
            }
            if (QL === 2) for (let i = 0; i < 7; i++) {
              const px = gx + 14 + hash2(gx + i * 31, gy) * 232;
              const py = gy + 12 + hash2(gy + i * 13, gx) * 166;
              circle3(px, py, 1.4, 2.2 + hash2(i, gy) * 3.6,
                rocky ? "rgba(122,94,64,0.7)" : "rgba(168,134,88,0.6)");
            }
          }
          if (QL > 0) { /* wind ripples / dune crest curves */
            for (let k = 0; k < 3; k++) {
              const yy = gy + 34 + k * 58 + (ci % 3) * 9;
              const pts = [];
              for (let fx = gx + 8; fx <= gx + 252; fx += 42)
                pts.push([fx, yy + Math.sin(fx * 0.012 + ci + k * 2) * 9, 0.35]);
              for (let i = 0; i < pts.length - 1; i++)
                line3(pts[i], pts[i + 1], rocky ? "rgba(120,92,60,0.4)" : "rgba(178,140,84,0.42)", 3.6);
            }
            if (rocky) for (let i = 0; i < 5; i++) {
              const rx = gx + 30 + ((i * 67 + ci * 31) % 200), ry = gy + 26 + ((i * 43 + ci * 17) % 140);
              circle3(rx, ry, 3, 7 + (i % 3) * 3, "rgba(130,100,70,0.65)");
            }
          }
        });
      }
    }
    /* oasis ponds (visual; palms cluster around them) */
    for (const pond of [[150,1180,72,44]]) {
      pushGround(pond[0], pond[1], () => {
        groundEllipse(pond[0], pond[1], pond[2] + 22, pond[3] + 16, "rgba(178,140,92,0.8)");
        groundEllipse(pond[0], pond[1], pond[2] + 9, pond[3] + 7, "rgba(140,116,80,0.85)");
        groundEllipse(pond[0], pond[1], pond[2], pond[3], "#35707f");
        groundEllipse(pond[0] - pond[2] * 0.18, pond[1] - pond[3] * 0.18, pond[2] * 0.62, pond[3] * 0.56, "#468a99");
        groundEllipse(pond[0] - pond[2] * 0.3, pond[1] - pond[3] * 0.3, pond[2] * 0.34, pond[3] * 0.3, "#5aa2ae");
        if (QL > 0) {
          const shimmer = Math.sin(now / 900 + pond[0]) * 8;
          line3([pond[0] - pond[2] * 0.5 + shimmer, pond[1], 0.6],
                [pond[0] + pond[2] * 0.4 + shimmer, pond[1] + 3, 0.6], "rgba(226,246,248,0.6)", 2.6);
          if (QL === 2 && G.weather === "clear")
            for (let i = 0; i < 5; i++) {
              const gx = pond[0] - pond[2] * 0.6 + hash2(pond[0], i * 3 + Math.floor(now / 800)) * pond[2] * 1.1;
              const gy = pond[1] - pond[3] * 0.5 + hash2(i * 5, pond[1]) * pond[3];
              line3([gx, gy, 0.65], [gx + 11, gy, 0.65], "rgba(255,240,196,0.8)", 2.2);
            }
          for (let i = 0; i < 12; i++) { /* reed fringe */
            const a = (i / 12) * Math.PI * 2 + pond[0] * 0.01;
            const rx = pond[0] + Math.cos(a) * (pond[2] + 6), ry = pond[1] + Math.sin(a) * (pond[3] + 5);
            line3([rx, ry, 0], [rx + Math.cos(a) * 3, ry, 13 + (i % 3) * 3], i % 2 ? "#5d7a3e" : "#6e8a46", 2);
          }
        }
      });
    }
  }
  /* ground variation patches + tufts + fences / stone lines */
  for (const pt of GROUND_DECOR.patches) {
    if (dist2(pt.x, pt.y, p.x, p.y) > 1650) continue;
    if (QL === 0 && pt.kind > 0.45) continue;
    pushGround(pt.x, pt.y, () => {
      groundEllipse(pt.x, pt.y, pt.r, pt.r * 0.55,
        DESERT
          ? (pt.kind < 0.55 ? "rgba(232,201,146,0.26)" : pt.kind < 0.82 ? "rgba(198,158,102,0.24)" : "rgba(160,124,80,0.22)")
          : (pt.kind < 0.55 ? "rgba(88,108,52,0.24)" : pt.kind < 0.82 ? "rgba(146,138,84,0.2)" : "rgba(104,86,58,0.24)"), pt.a);
      if (QL > 0) groundEllipse(pt.x - pt.r * 0.18, pt.y - pt.r * 0.1, pt.r * 0.55, pt.r * 0.3,
        DESERT ? "rgba(248,230,186,0.16)" : "rgba(172,172,110,0.13)", pt.a + 0.5);
    });
  }
    for (const fc of GROUND_DECOR.fences) {
    const mx = (fc[0] + fc[2]) / 2, my = (fc[1] + fc[3]) / 2;
    if (dist2(mx, my, p.x, p.y) > 1500) continue;
    pushGround(mx, my, () => {
      const len = Math.hypot(fc[2] - fc[0], fc[3] - fc[1]);
      const posts = Math.floor(len / 52);
      for (let i = 0; i <= posts; i++) {
        const t = i / Math.max(1, posts);
        const px = fc[0] + (fc[2] - fc[0]) * t, py = fc[1] + (fc[3] - fc[1]) * t;
        line3([px, py, 0], [px, py, 21], DESERT ? "#8a7358" : "#5d4a34", 4.2);
        if (QL > 0) circle3(px, py, 21.5, 2.6, DESERT ? "#a68c6c" : "#77644a");
      }
      line3([fc[0], fc[1], 17], [fc[2], fc[3], 17], DESERT ? "#9a8266" : "#6e5840", 3);
      line3([fc[0], fc[1], 9], [fc[2], fc[3], 9], DESERT ? "#8a7358" : "#63503a", 2.6);
      if (QL === 2) { /* sagging wire between posts */
        const mx2 = (fc[0] + fc[2]) / 2, my2 = (fc[1] + fc[3]) / 2;
        line3([fc[0], fc[1], 20], [mx2, my2, 16.5], "rgba(60,58,52,0.65)", 1.3);
        line3([mx2, my2, 16.5], [fc[2], fc[3], 20], "rgba(60,58,52,0.65)", 1.3);
      }
    });
  }
  /* persistent crater scorch + expanding shockwave rings */
  for (const sc of G.scorch) {
    if (dist2(sc.x, sc.y, p.x, p.y) > 1600) continue;
    pushGround(sc.x, sc.y, () => {
      groundEllipse(sc.x, sc.y, sc.r, sc.r * 0.72, "rgba(46,38,28,0.55)", sc.a);
      groundEllipse(sc.x, sc.y, sc.r * 0.58, sc.r * 0.42, "rgba(24,20,16,0.72)", sc.a + 0.4);
      groundEllipse(sc.x, sc.y, sc.r * 0.26, sc.r * 0.2, "rgba(12,10,8,0.8)", sc.a);
    });
  }
  for (const sw of G.shockwaves) {
    const age = (now - sw.at) / 1000;
    if (age > 0.85) continue;
    pushGround(sw.x, sw.y, () => {
      const r = 24 + age * (sw.big ? 330 : 200);
      ring3(sw.x, sw.y, 3, r, "rgba(232,220,192," + (0.5 * (1 - age / 0.85)) + ")", 5);
      ring3(sw.x, sw.y, 2, r * 0.78, "rgba(160,140,105," + (0.4 * (1 - age / 0.85)) + ")", 8);
    });
  }
  for (const road of ROADS) {
    for (let i = 0; i < road.pts.length - 1; i++) {
      const a = road.pts[i], b = road.pts[i + 1];
      const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1;
      const nx = (-dy / len) * (road.w / 2), ny = (dx / len) * (road.w / 2);
      pushGround((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, () => {
        poly3([[a[0]+nx*1.14,a[1]+ny*1.14,0.32],[a[0]-nx*1.14,a[1]-ny*1.14,0.32],[b[0]-nx*1.14,b[1]-ny*1.14,0.32],[b[0]+nx*1.14,b[1]+ny*1.14,0.32]],
          DESERT ? "#b89468" : "#8a7a56");
        poly3([[a[0]+nx,a[1]+ny,0.4],[a[0]-nx,a[1]-ny,0.4],[b[0]-nx,b[1]-ny,0.4],[b[0]+nx,b[1]+ny,0.4]],
          DESERT ? "#c8a878" : G.weather === "rain" ? "#8d7c5c" : "#a8946c");
        poly3([[a[0]+nx*0.34,a[1]+ny*0.34,0.48],[a[0]-nx*0.34,a[1]-ny*0.34,0.48],
               [b[0]-nx*0.34,b[1]-ny*0.34,0.48],[b[0]+nx*0.34,b[1]+ny*0.34,0.48]],
          DESERT ? "rgba(238,216,172,0.4)" : "rgba(196,178,138,0.35)"); /* worn centre */
        for (const off of [-0.46, 0.46]) { /* wheel ruts with a lit inner edge */
          line3([a[0]+nx*off, a[1]+ny*off, 0.55], [b[0]+nx*off, b[1]+ny*off, 0.55],
            DESERT ? "rgba(140,108,68,0.62)" : "rgba(84,68,44,0.58)", 6.5);
          if (QL > 0) line3([a[0]+nx*(off+0.13), a[1]+ny*(off+0.13), 0.58],
            [b[0]+nx*(off+0.13), b[1]+ny*(off+0.13), 0.58],
            DESERT ? "rgba(246,228,188,0.4)" : "rgba(214,196,156,0.36)", 2.2);
        }
        if (QL > 0) { /* edge stones + cracks + surface speckle */
          const steps = Math.max(2, Math.floor(len / 74));
          for (let si = 0; si <= steps; si++) {
            const t = si / steps;
            const ex = a[0] + dx * t, ey = a[1] + dy * t;
            const sideS = si % 2 ? 1 : -1;
            circle3(ex + nx * 1.08 * sideS, ey + ny * 1.08 * sideS, 1.6, 3.4 + hash2(ex, ey) * 3,
              DESERT ? "rgba(150,118,80,0.75)" : "rgba(122,112,96,0.75)");
            if (QL === 2 && si % 2 === 0) {
              const cxr = ex + nx * (hash2(ey, ex) - 0.5) * 1.1;
              const cyr = ey + ny * (hash2(ey, ex) - 0.5) * 1.1;
              line3([cxr - dy / len * 13, cyr + dx / len * 13, 0.62],
                    [cxr + dy / len * 9, cyr - dx / len * 9, 0.62],
                    DESERT ? "rgba(128,98,62,0.55)" : "rgba(76,64,44,0.55)", 1.8);
            }
          }
          if (DESERT) { /* wind-blown sand drift across the road */
            const t = 0.3 + hash2(a[0], b[1]) * 0.4;
            groundEllipse(a[0] + dx * t, a[1] + dy * t, road.w * 0.62, 17,
              "rgba(242,220,176,0.5)", Math.atan2(dy, dx) + 0.5);
          }
        }
        if (G.weather === "rain" && QL > 0) { /* puddle sheen with sky reflection */
          const mx2 = (a[0] + b[0]) / 2, my2 = (a[1] + b[1]) / 2;
          groundEllipse(mx2, my2, 46, 16, "rgba(150,178,198,0.5)", Math.atan2(dy, dx));
          groundEllipse(mx2 - 8, my2 - 3, 26, 8, "rgba(216,234,244,0.55)", Math.atan2(dy, dx));
          groundEllipse(a[0] + dx * 0.24, a[1] + dy * 0.24, 30, 11, "rgba(170,196,214,0.45)", Math.atan2(dy, dx));
        }
        const dashes = DESERT ? 0 : Math.floor(len / 56);
        for (let dsh = 0; dsh < dashes; dsh += 2) {
          const t0 = dsh / dashes, t1 = (dsh + 1) / dashes;
          line3([a[0]+dx*t0, a[1]+dy*t0, 0.8], [a[0]+dx*t1, a[1]+dy*t1, 0.8], "rgba(255,255,255,0.35)", 3);
        }
      });
    }
  }
  /* beach hedgehogs (Normandy only) */
  for (let x = 90; !DESERT && x < WORLD.w; x += 150) {
    const y = 225 + (x % 3) * 18;
    pushGround(x, y, () => {
      groundEllipse(x + 7, y + 6, 21, 10, "rgba(60,50,36,0.35)");
      line3([x-14,y+12,2],[x+14,y-12,17],"#4c4a44",4.6);
      line3([x+14,y+12,2],[x-14,y-12,17],"#5d5648",4.6);
      line3([x,y-16,2],[x,y+14,17],"#6b5a48",4.6);
      circle3(x, y, 15, 4.5, "#7a6248");
    });
  }
  /* zones */
  ZONES.forEach((z, i) => {
    const st = G.zoneState[i] || { owner: null, progress: 0 };
    pushGround(z.x, z.y, () => {
      const ring = [];
      for (let k = 0; k < 28; k++) {
        const a = (k / 28) * Math.PI * 2;
        ring.push([z.x + Math.cos(a) * z.r, z.y + Math.sin(a) * z.r, 0.6]);
      }
      poly3(ring, st.owner ? TEAM_COLORS[st.owner] + "40" : "rgba(242,234,210,0.20)",
        st.owner ? TEAM_COLORS[st.owner] : "rgba(242,234,210,0.85)");
      const c = project([z.x, z.y, 26]);
      if (c && c.depth < 1500) {
        const rad = clamp(15 * c.scale, 11, 26);
        g.fillStyle = "rgba(20,22,16,0.72)";
        g.beginPath(); g.arc(c.x, c.y, rad, 0, Math.PI * 2); g.fill();
        g.fillStyle = st.owner ? TEAM_COLORS[st.owner] : "#f2ead2";
        g.font = "700 " + (rad * 1.15) + "px 'Arial Narrow', sans-serif";
        g.textAlign = "center"; g.textBaseline = "middle";
        g.fillText(z.id, c.x, c.y + 1);
        if (G.mode === "domination" && Math.abs(st.progress) > 0.02 && Math.abs(st.progress) < 1) {
          g.fillStyle = "rgba(0,0,0,0.6)";
          g.fillRect(c.x - rad, c.y + rad + 4, rad * 2, 5);
          g.fillStyle = st.progress > 0 ? TEAM_COLORS.blue : TEAM_COLORS.red;
          g.fillRect(c.x - rad, c.y + rad + 4, rad * 2 * Math.abs(st.progress), 5);
        }
      }
    });
  });
  /* extraction zones (heist) */
  if (G.mode === "heist") {
    for (const t of ["blue", "red"]) {
      const ex = extractFor(t);
      pushGround(ex.x, ex.y, () => {
        ring3(ex.x, ex.y, 1, 95, TEAM_COLORS[t], 4);
        const c = project([ex.x, ex.y, 30]);
        if (c && c.depth < 1500) {
          g.fillStyle = "rgba(20,22,16,0.75)";
          const label = t === G.team ? "EXTRACT HERE" : "ENEMY EXTRACT";
          g.font = "700 13px system-ui, sans-serif";
          const w = g.measureText(label).width + 16;
          g.beginPath(); g.roundRect(c.x - w / 2, c.y - 11, w, 22, 6); g.fill();
          g.fillStyle = "#ffd76a"; g.textAlign = "center"; g.textBaseline = "middle";
          g.fillText(label, c.x, c.y + 1);
        }
      });
    }
  }
  /* shrink ring */
  if (G.mode === "lts") {
    pushGround(G.shrink.cx, G.shrink.cy, () => {
      ring3(G.shrink.cx, G.shrink.cy, 6, G.shrink.r, "rgba(255,90,60,0.95)", 5);
      ring3(G.shrink.cx, G.shrink.cy, 40, G.shrink.r, "rgba(255,90,60,0.35)", 3);
    });
  }
  /* artillery warnings */
  for (const a of G.artillery) {
    pushGround(a.x, a.y, () => {
      const pulse = 0.55 + 0.45 * Math.sin(now / 110);
      ring3(a.x, a.y, 1.5, a.r, "rgba(255,60,40," + pulse + ")", 4);
      circle3(a.x, a.y, 2, 10, "rgba(255,60,40,0.8)");
    });
  }
  /* track marks (darker/wider where tracks scrubbed in a turn) */
  for (const m of G.trackMarks) {
    pushGround(m.x, m.y, () => {
      const ca = Math.cos(m.angle), sa = Math.sin(m.angle);
      const scrub = m.scrub || 0, wdt = 7 + scrub * 4.5;
      for (const off of [-15, 15]) {
        const ox = -sa * off, oy = ca * off;
        poly3([
          [m.x+ox-ca*16, m.y+oy-sa*16, 0.5], [m.x+ox+ca*16, m.y+oy+sa*16, 0.5],
          [m.x+ox+ca*16-sa*wdt, m.y+oy+sa*16+ca*wdt, 0.5], [m.x+ox-ca*16-sa*wdt, m.y+oy-sa*16+ca*wdt, 0.5],
        ], "rgba(52,44,30," + (Math.min(0.55, 0.3 + scrub * 0.3) * m.life) + ")");
      }
    });
  }
  /* small detail props (nearby only, quality-gated, non-blocking) */
  for (const pr of propsForQuality(CURMAP, QL)) {
    if (dist2(pr.x, pr.y, p.x, p.y) > 1250) continue;
    pushGround(pr.x, pr.y, () => {
      const s = pr.s, ca = Math.cos(pr.ang), sa = Math.sin(pr.ang);
      const lp = (lx, ly, z) => [pr.x + lx * ca - ly * sa, pr.y + lx * sa + ly * ca, z];
      switch (pr.type) {
        case "pebble":
          circle3(pr.x, pr.y, 2, 5 * s, DESERT ? "#b89a72" : "#8a8a82");
          circle3(pr.x + 6 * s, pr.y + 3 * s, 1.5, 3.4 * s, DESERT ? "#a88a64" : "#7c7c74");
          break;
        case "grass": case "drygrass": case "flower":
          circle3(pr.x, pr.y, 5 * s, 7 * s, DESERT ? "rgba(178,160,96,0.85)" : "rgba(96,140,66,0.85)");
          if (pr.type === "flower") circle3(pr.x + 3, pr.y - 2, 9 * s, 2.2 * s, "#f2d86a");
          break;
        case "shrub": case "dryshrub":
          circle3(pr.x, pr.y, 8 * s, 11 * s, DESERT ? "#8a7f52" : "#5d7a44");
          circle3(pr.x + 7 * s, pr.y + 4 * s, 6 * s, 7 * s, DESERT ? "#7c7148" : "#4f6c3a");
          break;
        case "crate":
          poly3([lp(-7*s,-7*s,13*s), lp(7*s,-7*s,13*s), lp(7*s,7*s,13*s), lp(-7*s,7*s,13*s)], "#a8895a");
          poly3([lp(-7*s,7*s,0), lp(7*s,7*s,0), lp(7*s,7*s,13*s), lp(-7*s,7*s,13*s)], "#8a6f47");
          break;
        case "barrel": /* plain supply barrel, no warning band */
          circle3(pr.x, pr.y, 8 * s, 6.6 * s, "#6d7a6a");
          circle3(pr.x, pr.y, 17 * s, 5.8 * s, "#7d8a7a");
          break;
        case "sandpile":
          circle3(pr.x, pr.y, 4 * s, 10 * s, "#c2a878");
          circle3(pr.x + 8 * s, pr.y + 2 * s, 3 * s, 7 * s, "#b49c6e");
          break;
        case "sign":
          line3([pr.x, pr.y, 0], [pr.x, pr.y, 21 * s], "#6b5636", 2.4);
          poly3([lp(-9*s,0,23*s), lp(9*s,0,23*s), lp(9*s,0,15*s), lp(-9*s,0,15*s)], "#e2dcc8");
          break;
        case "fence":
          for (const fx of [-15, 0, 15]) line3(lp(fx*s,0,0), lp(fx*s,0,15*s), "#7a6440", 2.6);
          line3(lp(-17*s,0,12*s), lp(17*s,0,12*s), "#8a7250", 2.2);
          line3(lp(-17*s,0,6*s), lp(17*s,0,6*s), "#8a7250", 2.2);
          break;
        case "rubble":
          circle3(pr.x, pr.y, 3 * s, 8 * s, "#8d8a82");
          circle3(pr.x + 8 * s, pr.y + 3 * s, 2.4 * s, 5.5 * s, "#7e7b73");
          circle3(pr.x - 7 * s, pr.y - 3 * s, 2 * s, 4.5 * s, "#97948c");
          break;
        case "crater":
          circle3(pr.x, pr.y, 1, 14 * s, "rgba(74,60,42,0.75)");
          ring3(pr.x, pr.y, 1.2, 16 * s, "rgba(120,102,74,0.8)", 3);
          break;
        case "debris":
          poly3([lp(-8*s,-2*s,3*s), lp(8*s,-2*s,3*s), lp(8*s,2*s,3*s), lp(-8*s,2*s,3*s)], "#8a7a5e");
          break;
        case "bottles":
          circle3(pr.x, pr.y, 3.4 * s, 2 * s, "#5d7a52");
          circle3(pr.x + 5 * s, pr.y + 3 * s, 3 * s, 1.8 * s, "#7a6242");
          circle3(pr.x - 4 * s, pr.y + 4 * s, 2.6 * s, 2.2 * s, "#9aa0a4");
          break;
        case "log":
          line3(lp(-15*s,0,4.6*s), lp(15*s,0,4.6*s), "#7a6242", 7 * s);
          circle3(pr.x + 13 * s, pr.y + 8 * s, 3.4 * s, 5 * s, "#8a7250");
          break;
        case "pot":
          circle3(pr.x, pr.y, 5 * s, 6 * s, "#b98d5f");
          circle3(pr.x, pr.y, 10.4 * s, 6.6 * s, "#c99e6f");
          break;
        case "tyre":
          circle3(pr.x, pr.y, 3.6 * s, 7.6 * s, "#2c2c2e");
          circle3(pr.x, pr.y, 7.2 * s, 4.4 * s, "#55565a");
          break;
        case "pallet":
          poly3([lp(-10*s,-9*s,3.6*s), lp(10*s,-9*s,3.6*s), lp(10*s,9*s,3.6*s), lp(-10*s,9*s,3.6*s)], "#a8895a");
          break;
        case "ruts":
          for (const sd of [-1, 1])
            poly3([lp(-24*s, sd*13*s-2.8*s, 0.5), lp(24*s, sd*13*s-2.8*s, 0.5),
                   lp(24*s, sd*13*s+2.8*s, 0.5), lp(-24*s, sd*13*s+2.8*s, 0.5)],
              "rgba(52,44,30,0.3)");
          break;
        default:
          circle3(pr.x, pr.y, 2, 5 * s, "#8a8a82");
      }
    });
  }
  /* landmines: dirt mound, disc body, pressure plate, team ring, LED.
     Friendly always visible; hostile only when spotted (460). */
  for (const m of G.mines) {
    const own = mineFriendly(m);
    const distP = dist2(p.x, p.y, m.x, m.y);
    if (!own && distP > MINE_SPOT_R) continue;
    pushGround(m.x, m.y, () => {
      const age = now - (m.at || now);
      const settle = 0.82 + 0.18 * Math.min(1, age / 320);
      const arming = now < (m.armAt || 0);
      circle3(m.x, m.y, 1.2, 15.5 * settle, DESERT ? "#a8845c" : "#6b5a40");       /* dirt mound */
      ring3(m.x, m.y, 1.8, 13.4 * settle, own ? "rgba(127,220,110,0.9)" : "rgba(255,80,60,0.95)", 2.6);
      circle3(m.x, m.y, 3.4, 10.5 * settle, "#454a3a");                              /* disc body */
      circle3(m.x, m.y, 5.4, 8.8 * settle, own ? "#d8dcc8" : "#c2452e");             /* warning stripe */
      circle3(m.x, m.y, 6.6, 6.4 * settle, "#5c6052");                               /* pressure plate */
      const a = (m.seed || 0) * 1.7;
      line3([m.x - Math.cos(a) * 5, m.y - Math.sin(a) * 5, 8], [m.x + Math.cos(a) * 5, m.y + Math.sin(a) * 5, 8], "#2c2e28", 2);
      line3([m.x + Math.sin(a) * 5, m.y - Math.cos(a) * 5, 8], [m.x - Math.sin(a) * 5, m.y + Math.cos(a) * 5, 8], "#2c2e28", 2);
      const ledOn = arming ? Math.sin(now / 68 + (m.seed || 0) * 9) > 0
        : Math.sin(now / 620 + (m.seed || 0) * 9) > 0.25;
      if (ledOn) circle3(m.x + 4.6, m.y, 9, 2.1, arming ? "#ffb84d" : own ? "#8fe063" : "#ff5040");
      if (!own && distP < 195)
        ring3(m.x, m.y, 2, 19 + Math.sin(now / 150) * 4, "rgba(255,64,44,0.85)", 3);
    });
  }
  pushGround(CRATER.x, CRATER.y, () => {
    groundEllipse(CRATER.x, CRATER.y, CRATER.r + 26, (CRATER.r + 26) * 0.72,
      DESERT ? "rgba(138,106,66,0.95)" : "rgba(93,82,64,0.95)");
    groundEllipse(CRATER.x, CRATER.y, CRATER.killR + 12, (CRATER.killR + 12) * 0.72,
      DESERT ? "rgba(94,70,48,0.98)" : "rgba(60,52,40,0.98)");
    groundEllipse(CRATER.x, CRATER.y, CRATER.killR * 0.66, CRATER.killR * 0.48,
      "rgba(18,14,10,0.98)");
    for (let i = 0; i < 14; i++) {
      const a = i / 14 * Math.PI * 2 + hash2(i, 7) * 0.3;
      const rx = CRATER.x + Math.cos(a) * (CRATER.r + 4), ry = CRATER.y + Math.sin(a) * (CRATER.r + 4) * 0.92;
      circle3(rx, ry, 7, 11 + hash2(i, 3) * 9, DESERT ? "#96754e" : "#6e6a60");
    }
  });
  groundItems.sort((a, b) => b.depth - a.depth);
  for (const it of groundItems) it.draw();

  /* raised boxes with a procedural material: soft layered sun shadow,
     ambient-occlusion skirt at the base, warm sun / cool shade faces,
     masonry courses, staggered joints and weather speckle (opts) */
  const box = (x, y, w, h, height, top, side, sideDark, opts) => {
    opts = opts || {};
    const cxB = x + w / 2, cyB = y + h / 2;
    const distB = Math.hypot(cxB - p.x, cyB - p.y);
    if (height > 10) { /* soft shadow cast south-east, penumbra layers */
      const so = Math.min(46, height * (DESERT ? 0.34 : 0.48));
      const layers = QL === 2 ? 3 : QL === 1 ? 2 : 1;
      const shadowCol = DESERT ? "rgba(96,68,40," : "rgba(26,32,18,";
      for (let li = layers - 1; li >= 0; li--) {
        const ex = li * 9, ox = so + li * 7, oy = so * 0.6 + li * 5;
        poly3([[x+ox-ex,y+oy-ex*0.6,0.4],[x+w+ox+ex,y+oy-ex*0.6,0.4],
               [x+w+ox+ex,y+h+oy+ex*0.6,0.4],[x+ox-ex,y+h+oy+ex*0.6,0.4]],
          shadowCol + (li === 0 ? 0.3 : 0.13) + ")");
      }
      /* contact AO: dark skirt hugging the footprint */
      if (QL > 0) {
        const ao = 7;
        poly3([[x-ao,y-ao,0.42],[x+w+ao,y-ao,0.42],[x+w+ao,y+h+ao,0.42],[x-ao,y+h+ao,0.42]],
          DESERT ? "rgba(110,82,50,0.28)" : "rgba(24,30,16,0.3)");
      }
    }
    const corners = [[x,y,0],[x+w,y,0],[x+w,y+h,0],[x,y+h,0]];
    const faceShade = [1.05, 0.78, 0.94, 1.12]; /* N E S W vs west-northwest sun */
    const faces = [];
    for (let i = 0; i < 4; i++) {
      const a = corners[i], b = corners[(i + 1) % 4];
      const base = i % 2 === 0 ? side : sideDark;
      faces.push({
        depth: depthOf((a[0]+b[0])/2, (a[1]+b[1])/2, height / 2),
        draw: () => poly3([a, b, [b[0],b[1],height], [a[0],a[1],height]], faceTint(base, faceShade[i])),
      });
    }
    faces.sort((a, b) => b.depth - a.depth);
    for (const fc of faces) fc.draw();
    poly3(corners.map((c) => [c[0], c[1], height]), faceTint(top, 1.14));
    if (QL === 0 || distB > 1750) return;
    const normals = [[0,-1],[1,0],[0,1],[-1,0]];
    const courseCol = opts.courseCol || "rgba(40,36,28,0.34)";
    if (opts.course && height > opts.course * 1.4) { /* horizontal masonry / strata courses */
      for (let i = 0; i < 4; i++) {
        const a = corners[i], b = corners[(i + 1) % 4], nrm = normals[i];
        for (let z = opts.course; z < height - 3; z += opts.course) {
          line3([a[0]+nrm[0]*0.7, a[1]+nrm[1]*0.7, z], [b[0]+nrm[0]*0.7, b[1]+nrm[1]*0.7, z],
            courseCol, 1.7);
        }
      }
    }
    if (QL === 2 && opts.vert && distB < 1250) { /* staggered vertical joints, S + E faces */
      for (const i of [1, 2]) {
        const a = corners[i], b = corners[(i + 1) % 4], nrm = normals[i];
        const flen = Math.hypot(b[0]-a[0], b[1]-a[1]);
        const stepZ = opts.course || height;
        for (let z0 = 0, row = 0; z0 < height - 2; z0 += stepZ, row++) {
          const off = (row % 2) * opts.vert * 0.5;
          for (let d = opts.vert * 0.6 + off; d < flen - 4; d += opts.vert) {
            const t = d / flen;
            const px = a[0] + (b[0]-a[0]) * t + nrm[0] * 0.7;
            const py = a[1] + (b[1]-a[1]) * t + nrm[1] * 0.7;
            line3([px, py, z0 + 1.5], [px, py, Math.min(height - 1.5, z0 + stepZ - 1.5)],
              courseCol, 1.5);
          }
        }
      }
    }
    if (QL === 2 && opts.speckle && distB < 1100) { /* weather speckle: stains, chips, dust */
      const n = Math.min(26, opts.speckle);
      for (let i = 0; i < n; i++) {
        const hx = hash2(x + i * 13.7, y + i * 7.1), hy = hash2(y + i * 11.3, x + i * 5.9);
        const onTop = i % 3 === 0;
        const px = x + 3 + hx * Math.max(4, w - 6);
        if (onTop) {
          circle3(px, y + 3 + hy * Math.max(4, h - 6), height + 0.7, 2.6 + hx * 4.5,
            opts.speckleCol || "rgba(52,46,36,0.3)");
        } else {
          circle3(px, y + h + 0.8, 3 + hy * Math.max(4, height - 7), 2.4 + hy * 4,
            opts.speckleCol || "rgba(52,46,36,0.3)");
        }
      }
    }
    if (opts.topLines && QL > 0 && distB < 1400) { /* roof / slab seams across the top */
      for (let d = opts.topLines; d < w - 4; d += opts.topLines)
        line3([x + d, y + 2, height + 0.6], [x + d, y + h - 2, height + 0.6], courseCol, 1.6);
    }
  };
  const OB_H = { house:95, bunker:52, hedge:46, wall:21, ruin:58, haystack:46, wreck:34, sandbag:22, stonewall:34, crater:0, trench:0,
    sandstone:78, rock:88, tower:118, fueltank:64, pipeline:26, warehouse:72, dune:0 };
  OBSTACLES.forEach((o, oi) => {
    const flat = o.kind === "crater" || o.kind === "trench" || o.kind === "dune" || o.kind === "hill" || o.kind === "embankment";
    pushItem(o.x + o.w / 2, o.y + o.h / 2, 20, () => {
      const hpFrac = clamp((G.obstacleHp[oi] == null ? OBSTACLE_HP[o.kind] : G.obstacleHp[oi]) / OBSTACLE_HP[o.kind], 0, 1);
      if (G.destroyedObstacles.has(oi)) {
        box(o.x + 4, o.y + 4, Math.max(8, o.w - 8), Math.max(8, o.h - 8), 7, "#4c463c", "#3a352c", "#2e2a22", { speckle: 16 });
        circle3(o.x + o.w * 0.3, o.y + o.h / 2, 9, 13, "#5a5348");
        circle3(o.x + o.w * 0.7, o.y + o.h / 2, 8, 10, "#443e34");
        if (QL > 0) {
          line3([o.x + o.w * 0.2, o.y + o.h * 0.3, 8], [o.x + o.w * 0.55, o.y + o.h * 0.7, 20], "#3a2e22", 4);
          line3([o.x + o.w * 0.75, o.y + o.h * 0.25, 8], [o.x + o.w * 0.45, o.y + o.h * 0.65, 16], "#443628", 3.4);
          const ph = (now / 3200 + oi * 0.23) % 1;
          circle3(o.x + o.w / 2 + ph * 18, o.y + o.h / 2, 16 + ph * 44, 6 + ph * 12,
            "rgba(80,76,70," + (0.34 * (1 - ph)) + ")");
        }
        return;
      }
      if (o.kind === "hedge") {
        box(o.x, o.y, o.w, o.h, 26, "#3d5629", "#2f4522", "#24381b", { speckle: 18, speckleCol: "rgba(18,30,14,0.45)" });
        const horiz = o.w >= o.h, len = horiz ? o.w : o.h;
        const step = QL === 2 ? 19 : QL === 1 ? 26 : 34;
        for (let d = 10, k = 0; d < len; d += step, k++) {
          const jx = (hash2(o.x + d, o.y) - 0.5) * 9, jy = (hash2(o.y, o.x + d) - 0.5) * 9;
          const hx = (horiz ? o.x + d : o.x + o.w / 2) + jx;
          const hy = (horiz ? o.y + o.h / 2 : o.y + d) + jy;
          const rr = 14.5 + hash2(d, o.x + o.y) * 5;
          circle3(hx + 4, hy + 4, 26, rr, "#2c4420");           /* shadowed underlayer */
          circle3(hx, hy, 33, rr * 0.94, "#3c5a2a");
          circle3(hx - 4, hy - 3, 41, rr * 0.72, "#4e7034");
          if (QL > 0) circle3(hx - 7, hy - 5, 48, rr * 0.46, "#688c44"); /* sunlit crown */
          if (QL === 2) {
            circle3(hx + rr * 0.4, hy + 3, 38, rr * 0.34, "#44642e");
            if (k % 5 === 2) circle3(hx + 6, hy + 4, 43, 2.6, "#a83a30"); /* berries */
            if (k % 4 === 0) line3([hx, hy, 20], [hx + 7, hy + 5, 44], "#4a3a26", 2); /* twig */
          }
        }
      } else if (o.kind === "wall") {
        box(o.x, o.y, o.w, o.h, 21, DESERT ? "#c4b498" : "#a4a49a", DESERT ? "#a49478" : "#82827a", DESERT ? "#8a7c62" : "#6c6c62", { course: 7, vert: 46, speckle: 14 });
        if (QL > 0) {
          for (let px = o.x + 44; px < o.x + o.w - 8; px += 88) {
            line3([px, o.y + o.h + 0.6, 2], [px, o.y + o.h + 0.6, 20], "rgba(70,70,62,0.65)", 2);
          }
          for (let px = o.x + 30; px < o.x + o.w - 20; px += 150) {
            line3([px, o.y + o.h + 0.7, 18], [px + 13, o.y + o.h + 0.7, 9], "rgba(58,58,50,0.7)", 1.7);
            line3([px + 13, o.y + o.h + 0.7, 9], [px + 6, o.y + o.h + 0.7, 2], "rgba(58,58,50,0.7)", 1.7);
            circle3(px + 40, o.y + o.h + 1, 4, 7, "rgba(84,104,58,0.55)");
          }
          line3([o.x + 2, o.y + 2, 22], [o.x + o.w - 2, o.y + 2, 22], "rgba(240,240,228,0.5)", 2.4);
          for (let px = o.x + 16; px < o.x + o.w - 6; px += 32)
            circle3(px, o.y + o.h / 2, 22.5, 6.5, (px / 32) % 2 ? "rgba(210,208,196,0.75)" : "rgba(178,176,164,0.75)");
          if (!DESERT) for (let px = o.x + 60; px < o.x + o.w - 20; px += 170)
            poly3([[px,o.y+o.h+0.8,19],[px+16,o.y+o.h+0.8,19],[px+12,o.y+o.h+0.8,3],[px+3,o.y+o.h+0.8,3]],
              "rgba(74,96,54,0.5)"); /* moss stain */
        }
      } else if (o.kind === "bunker") {
        box(o.x, o.y, o.w, o.h, 44, DESERT ? "#c9b088" : "#8b8b81", DESERT ? "#a8906a" : "#6f6f65", DESERT ? "#8f7856" : "#595950", { course: 11, vert: 33, speckle: 18 });
        box(o.x - 5, o.y - 5, o.w + 10, o.h + 10, 50, DESERT ? "#bda37c" : "#7d7d73", DESERT ? "#9c8460" : "#62625a", DESERT ? "#826c4e" : "#4f4f47", { topLines: 19, speckle: 12 });
        poly3([[o.x+o.w/2-19,o.y+o.h+5.6,25],[o.x+o.w/2+19,o.y+o.h+5.6,25],
               [o.x+o.w/2+19,o.y+o.h+5.6,36],[o.x+o.w/2-19,o.y+o.h+5.6,36]], "#141410");
        poly3([[o.x+o.w/2-19,o.y+o.h+5.7,36],[o.x+o.w/2+19,o.y+o.h+5.7,36],
               [o.x+o.w/2+19,o.y+o.h+5.7,39],[o.x+o.w/2-19,o.y+o.h+5.7,39]], "#9c9c90");
        if (QL > 0) {
          for (let i = 0; i < 6; i++) circle3(o.x + 8 + i * 11, o.y + o.h + 9, 6, 6.5, i % 2 ? "#8a7a58" : "#7a6c4e");
          circle3(o.x + 16, o.y + 12, 52, 11, "rgba(74,92,52,0.6)");
          circle3(o.x + o.w - 14, o.y + o.h - 8, 52, 9, "rgba(74,92,52,0.55)");
          line3([o.x + 10, o.y + o.h + 5.8, 42], [o.x + 22, o.y + o.h + 5.8, 28], "rgba(52,52,46,0.75)", 1.8);
          line3([o.x + 22, o.y + o.h + 5.8, 28], [o.x + 16, o.y + o.h + 5.8, 14], "rgba(52,52,46,0.75)", 1.8);
          if (QL === 2) { /* camouflage netting draped on the roof edge */
            for (let i = 0; i < 5; i++) {
              const nx = o.x + 6 + i * (o.w - 8) / 4;
              circle3(nx, o.y + o.h + 3, 47 - (i % 2) * 5, 8.5, i % 2 ? "rgba(84,102,56,0.75)" : "rgba(66,84,46,0.75)");
            }
            poly3([[o.x+o.w-16,o.y+o.h+5.9,44],[o.x+o.w-6,o.y+o.h+5.9,44],
                   [o.x+o.w-9,o.y+o.h+5.9,16],[o.x+o.w-14,o.y+o.h+5.9,16]],
              "rgba(58,58,50,0.45)"); /* rain stain */
          }
        }
      } else if (o.kind === "crater") {
        const cx = o.x + o.w / 2, cy = o.y + o.h / 2;
        groundEllipse(cx, cy, o.w * 0.58, o.h * 0.58, DESERT ? "#a8845c" : "#5a4a34");
        groundEllipse(cx, cy, o.w * 0.46, o.h * 0.46, DESERT ? "#8a6c48" : "#463826");
        groundEllipse(cx, cy, o.w * 0.32, o.h * 0.32, DESERT ? "#6e5638" : "#332818");
        if (QL > 0) {
          for (let i = 0; i < 7; i++) {
            const a = i * 0.9 + oi;
            circle3(cx + Math.cos(a) * o.w * 0.5, cy + Math.sin(a) * o.h * 0.5, 4, 6 + (i % 3) * 2.4, "#6a583e");
          }
          groundEllipse(cx + 6, cy + 4, o.w * 0.2, o.h * 0.16, "rgba(70,84,74,0.55)");
          groundEllipse(cx - o.w * 0.3, cy - o.h * 0.34, o.w * 0.34, o.h * 0.16,
            DESERT ? "rgba(246,226,178,0.5)" : "rgba(150,132,96,0.45)"); /* sunlit rim */
          groundEllipse(cx + o.w * 0.28, cy + o.h * 0.3, o.w * 0.3, o.h * 0.14,
            "rgba(28,22,16,0.4)"); /* shadowed rim */
          if (!DESERT && QL === 2) { /* rain puddle in the pit */
            groundEllipse(cx - 4, cy + 2, o.w * 0.16, o.h * 0.12, "rgba(150,178,196,0.55)");
            line3([cx - o.w * 0.1, cy, 1], [cx + o.w * 0.04, cy + 2, 1], "rgba(230,242,248,0.7)", 2);
          }
        }
      } else if (o.kind === "trench") {
        const horiz = o.w >= o.h;
        box(o.x, o.y, o.w, o.h, 5, DESERT ? "#9a7a52" : "#4a3a26", DESERT ? "#826444" : "#3c2f1e", DESERT ? "#6e5638" : "#332818", { speckle: 16, speckleCol: "rgba(30,22,14,0.4)" });
        if (QL > 0) {
          const len = horiz ? o.w : o.h;
          for (let d = 8; d < len - 4; d += 22) {
            const px = horiz ? o.x + d : o.x + o.w / 2, py = horiz ? o.y + o.h / 2 : o.y + d;
            line3([px - (horiz ? 0 : 11), py - (horiz ? 11 : 0), 7],
                  [px + (horiz ? 0 : 11), py + (horiz ? 11 : 0), 7], "#6e5840", 3.4);
          }
          /* sandbag lip along the front edge */
          for (let d = 10; d < len; d += 20) {
            const px = horiz ? o.x + d : o.x + 3, py = horiz ? o.y + 3 : o.y + d;
            circle3(px, py, 9, 7.5, (d / 20) % 2 ? "#8a7a58" : "#7a6c4e");
            if (QL === 2) circle3(px - 2, py - 1, 12.5, 4.4, "#a08c64");
          }
          if (QL === 2) for (let d = 16; d < len - 6; d += 34) { /* revetment posts */
            const px = horiz ? o.x + d : o.x + o.w - 4, py = horiz ? o.y + o.h - 4 : o.y + d;
            line3([px, py, 0], [px, py, 13], "#5d4a34", 3.4);
          }
        }
      } else if (o.kind === "sandbag") {
        box(o.x, o.y, o.w, o.h, 17, "#8a7a58", "#75664a", "#64563e", { course: 6, vert: 17, courseCol: "rgba(52,44,30,0.5)" });
        const horiz = o.w >= o.h, len = horiz ? o.w : o.h;
        for (let d = 9; d < len; d += 17) {
          const px = horiz ? o.x + d : o.x + o.w / 2, py = horiz ? o.y + o.h / 2 : o.y + d;
          circle3(px + 3, py + 3, 16, 9, "#6e5f44");
          circle3(px, py, 20, 9.5, (d / 17) % 2 ? "#97855f" : "#847252");
          if (QL > 0) circle3(px - 3, py - 2, 25, 6, "#b09c72");
          if (QL === 2) line3([px - 5, py + (horiz ? 7 : 0), 22], [px + 5, py + (horiz ? 7 : 0), 22],
            "rgba(70,60,42,0.55)", 1.6); /* bag seam */
        }
      } else if (o.kind === "stonewall") {
        box(o.x, o.y, o.w, o.h, 30, DESERT ? "#b89c72" : "#9a968c", DESERT ? "#9c825e" : "#7e7a70", DESERT ? "#826c4e" : "#6a665c", { course: 10, vert: 24, speckle: 16 });
        if (QL > 0) {
          const horiz = o.w >= o.h, len = horiz ? o.w : o.h;
          for (let d = 14; d < len - 6; d += 26) {
            const px = horiz ? o.x + d : o.x + o.w / 2, py = horiz ? o.y + o.h / 2 : o.y + d;
            circle3(px, py, 32, 8, (d / 26) % 2 ? "#a8a49a" : "#8f8b81");
            line3([px, py + (horiz ? o.h / 2 + 0.6 : 0), 4], [px, py + (horiz ? o.h / 2 + 0.6 : 0), 26],
              "rgba(70,66,58,0.6)", 1.8);
          }
          circle3(o.x + o.w * 0.3, o.y + o.h / 2, 34, 7, "rgba(84,104,58,0.6)");
          if (QL === 2 && !DESERT) for (let d = 22; d < len - 8; d += 44) {
            const px = horiz ? o.x + d : o.x + o.w / 2, py = horiz ? o.y + o.h + 1 : o.y + d;
            poly3([[px-7,py,26],[px+7,py,26],[px+5,py,8],[px-5,py,8]], "rgba(76,98,56,0.45)");
          }
        }
      } else if (o.kind === "ruin") {
        /* two broken walls meeting at a corner + rubble */
        box(o.x, o.y, o.w, 16, 54, DESERT ? "#d8bc8c" : "#b8a888", DESERT ? "#c0a474" : "#a08d6c", DESERT ? "#a88c5e" : "#8a795c", { course: 9, vert: 20, speckle: 18 });
        box(o.x, o.y, 16, o.h, 44, DESERT ? "#d0b484" : "#b0a07e", DESERT ? "#b89c6a" : "#97835f", DESERT ? "#9c8458" : "#7f6f50", { course: 9, vert: 20, speckle: 14 });
        box(o.x + o.w - 34, o.y + o.h - 14, 34, 14, 26, DESERT ? "#c8ac7a" : "#a8946c", DESERT ? "#ae9464" : "#8a795c", DESERT ? "#947c52" : "#75664a", { course: 9, vert: 17 });
        if (QL > 0) {
          poly3([[o.x+24,o.y+16.6,30],[o.x+40,o.y+16.6,30],[o.x+40,o.y+16.6,46],[o.x+24,o.y+16.6,46]], "#2c2620");
          line3([o.x + 52, o.y + 16.7, 52], [o.x + 62, o.y + 16.7, 34], "rgba(40,34,28,0.8)", 2);
          line3([o.x + 62, o.y + 16.7, 34], [o.x + 56, o.y + 16.7, 18], "rgba(40,34,28,0.8)", 2);
          for (let i = 0; i < 5; i++) {
            circle3(o.x + 26 + i * 13, o.y + o.h - 12 - (i % 2) * 9, 6, 8 - (i % 3), i % 2 ? "#8a7a62" : "#6e5f4a");
          }
          line3([o.x + o.w - 8, o.y + 10, 6], [o.x + o.w - 26, o.y + 30, 30], "#4c3a26", 4);
          if (QL === 2) {
            for (let i = 0; i < 3; i++) /* charred beam ends on the broken wall */
              line3([o.x + 18 + i * 24, o.y + 8, 52], [o.x + 24 + i * 24, o.y + 22, 40], "#33261a", 3.6);
            for (let i = 0; i < 6; i++) /* brick spill */
              circle3(o.x + 22 + hash2(oi, i * 3) * (o.w - 40), o.y + o.h - 8 - hash2(i, oi) * 14,
                4.5, 4 + hash2(i * 7, oi) * 3, i % 2 ? "#9c5a44" : "#8a4f3a");
            if (!DESERT) for (let i = 0; i < 4; i++) /* ivy climbing the corner */
              circle3(o.x + 6 + (i % 2) * 7, o.y + 17.5, 12 + i * 10, 5.6, i % 2 ? "rgba(66,94,44,0.66)" : "rgba(52,78,36,0.66)");
          }
        }
      } else if (o.kind === "haystack") {
        const cx = o.x + o.w / 2, cy = o.y + o.h / 2;
        if (QL > 0) groundEllipse(cx + 12, cy + 9, 34, 19, "rgba(30,34,20,0.3)");
        circle3(cx, cy, 12, 27, "#a8893e");
        circle3(cx, cy, 24, 22, "#c0a04c");
        circle3(cx - 3, cy - 3, 36, 16, "#d2b25e");
        circle3(cx - 4, cy - 4, 46, 9.5, "#e2c472");
        if (QL > 0) for (let i = 0; i < 10; i++) {
          const a = i * 0.63 + oi;
          line3([cx + Math.cos(a) * 7, cy + Math.sin(a) * 7, 42],
                [cx + Math.cos(a) * 26, cy + Math.sin(a) * 26, 9],
                i % 2 ? "rgba(140,110,44,0.65)" : "rgba(238,214,150,0.55)", 2);
        }
        if (QL === 2) ring3(cx, cy, 24, 21.5, "rgba(110,88,40,0.6)", 2); /* binding rope */
      } else if (o.kind === "wreck") {
        const cx = o.x + o.w / 2, cy = o.y + o.h / 2;
        box(o.x + 4, o.y + 4, o.w - 8, o.h - 8, 19, "#3f3f3a", "#33332e", "#282824", { speckle: 20, speckleCol: "rgba(140,84,44,0.5)" });
        box(cx - 17, cy - 13, 34, 26, 30, "#45453f", "#383832", "#2c2c28", { speckle: 14, speckleCol: "rgba(140,84,44,0.55)" });
        line3([cx + 12, cy, 27], [cx + 44, cy + 13, 14], "#26261f", 5);
        if (QL > 0) {
          circle3(cx - 24, cy, 23, 10, "rgba(24,22,20,0.75)");
          circle3(cx + 20, cy - 6, 24, 7, "rgba(120,70,40,0.55)");
          const ph = (now / 3600 + oi * 0.31) % 1;
          circle3(cx + ph * 16, cy, 34 + ph * 40, 5 + ph * 10, "rgba(70,66,60," + (0.3 * (1 - ph)) + ")");
          if (QL === 2) {
            for (let i = 0; i < 7; i++) { /* thrown track links beside the hull */
              const tx = o.x + 8 + i * 11;
              line3([tx, o.y + o.h + 7, 3], [tx + 8, o.y + o.h + 10, 3], "#2c2c28", 3.6);
            }
            poly3([[cx-30,o.y+o.h-3,18],[cx-18,o.y+o.h-3,18],[cx-21,o.y+o.h-3,4],[cx-27,o.y+o.h-3,4]],
              "rgba(150,88,48,0.55)"); /* rust weep */
            circle3(cx - 6, cy - 4, 32.5, 6.5, "#1e1e1a"); /* open hatch */
            circle3(cx + 26, cy + 10, 21, 5.5, "rgba(120,70,40,0.6)");
          }
        }
      } else if (o.kind === "dune") {
        /* rolling sand mound: layered ellipses + sunlit crest (drive over it) */
        const cx = o.x + o.w / 2, cy = o.y + o.h / 2;
        groundEllipse(cx + 14, cy + 10, o.w * 0.56, o.h * 0.58, "rgba(168,130,84,0.55)");
        groundEllipse(cx, cy, o.w * 0.54, o.h * 0.56, "#e6c68e");
        groundEllipse(cx - o.w * 0.06, cy - o.h * 0.08, o.w * 0.4, o.h * 0.42, "#eccd97");
        groundEllipse(cx - o.w * 0.1, cy - o.h * 0.14, o.w * 0.26, o.h * 0.28, "#f2d8a4");
        if (QL > 0) {
          const crest = [];
          for (let k = 0; k <= 8; k++) {
            const t = k / 8;
            crest.push([o.x + o.w * (0.14 + t * 0.72),
              cy - o.h * 0.16 + Math.sin(t * Math.PI * 1.6 + oi) * o.h * 0.1, 1.2]);
          }
          for (let i = 0; i < crest.length - 1; i++)
            line3(crest[i], crest[i + 1], "rgba(255,240,200,0.75)", 3.2);
          groundEllipse(cx + o.w * 0.16, cy + o.h * 0.2, o.w * 0.34, o.h * 0.3,
            "rgba(196,152,96,0.55)"); /* slip-face shadow */
          for (let i = 0; i < 6; i++) {
            const gx = o.x + o.w * (0.18 + i * 0.13), gy = cy + o.h * (0.1 + (i % 3) * 0.13);
            line3([gx, gy, 0.8], [gx + 30, gy + 7, 0.8], "rgba(178,140,84,0.5)", 2.6);
            if (QL === 2) line3([gx, gy - 9, 0.85], [gx + 24, gy - 3, 0.85], "rgba(250,234,196,0.55)", 2.2);
          }
          if (QL === 2) for (let i = 0; i < 3; i++) { /* dry grass on the crest */
            const gx = cx - o.w * 0.2 + i * o.w * 0.18, gy = cy - o.h * 0.12;
            line3([gx, gy, 1], [gx - 3, gy, 11], "#a89458", 1.8);
            line3([gx, gy, 1], [gx + 3, gy, 13], "#b8a05e", 1.8);
          }
        }
      } else if (o.kind === "rock") {
        /* canyon / mountain rock mass with strata + ledge plateau */
        const cx = o.x + o.w / 2, cy = o.y + o.h / 2;
        const seedR = ((oi * 53) % 17) / 17; /* per-rock variation */
        const tall = o.ledge ? 52 : 70 + seedR * 26;
        const shX = (seedR - 0.5) * o.w * 0.16;
        box(o.x + 3, o.y + 3, o.w - 6, o.h - 6, tall * 0.55, "#a8845e", "#8a6c4a", "#70563a", { course: 15, speckle: 18, courseCol: "rgba(84,60,38,0.5)" });
        box(o.x + o.w * 0.1 + shX, o.y + o.h * 0.12, o.w * 0.8, o.h * 0.76, tall * 0.82, "#b89468", "#96754e", "#7c6040", { course: 16, speckle: 16, courseCol: "rgba(84,60,38,0.5)" });
        box(o.x + o.w * 0.22 - shX, o.y + o.h * 0.24, o.w * 0.56, o.h * 0.52, tall, "#c4a071", "#a07a52", "#866644", { course: 17, speckle: 14, courseCol: "rgba(84,60,38,0.48)" });
        if (QL > 0) { /* sun facet + shadow facet on the front face */
          poly3([[o.x + 6, o.y + o.h + 0.6, 4],
                 [o.x + o.w * (0.34 + seedR * 0.2), o.y + o.h + 0.6, tall * 0.8],
                 [o.x + o.w * 0.12, o.y + o.h + 0.6, tall * 0.52]],
                "rgba(216,182,130,0.5)");
          poly3([[o.x + o.w - 6, o.y + o.h + 0.6, 4],
                 [o.x + o.w * (0.62 + seedR * 0.16), o.y + o.h + 0.6, tall * 0.72],
                 [o.x + o.w * 0.88, o.y + o.h + 0.6, tall * 0.4]],
                "rgba(96,72,46,0.42)");
        }
        if (QL > 0) {
          for (let i = 0; i < 3; i++) {
            const yy = o.y + o.h + 1, zz = 16 + i * (tall * 0.26);
            line3([o.x + 8, yy, zz], [o.x + o.w - 8, yy, zz + 4], "rgba(90,66,42,0.55)", 2.4);
          }
          circle3(cx - o.w * 0.28, cy, tall + 4, Math.min(17, o.w * 0.12), "#cdaa7a");
          circle3(cx + o.w * 0.24, cy + 4, tall + 2, Math.min(13, o.w * 0.09), "#b89468");
          if (QL === 2) {
            for (let i = 0; i < 8; i++) { /* scree apron */
              const sx2 = o.x + 10 + hash2(oi * 3, i * 7) * (o.w - 20);
              circle3(sx2, o.y + o.h + 6 + hash2(i, oi) * 12, 3.5, 4 + hash2(i * 3, oi) * 5,
                i % 2 ? "#a8845e" : "#8a6c4a");
            }
            const crx = o.x + o.w * (0.3 + seedR * 0.35); /* vertical crack */
            line3([crx, o.y + o.h + 1.2, tall * 0.78], [crx + 9, o.y + o.h + 1.2, tall * 0.45], "rgba(70,50,32,0.7)", 2.2);
            line3([crx + 9, o.y + o.h + 1.2, tall * 0.45], [crx + 2, o.y + o.h + 1.2, tall * 0.16], "rgba(70,50,32,0.7)", 2.2);
            line3([o.x + o.w * 0.24 - shX, o.y + o.h * 0.26, tall + 1],
                  [o.x + o.w * 0.76 - shX, o.y + o.h * 0.26, tall + 1], "rgba(250,232,196,0.65)", 2.6);
          }
          if (o.ledge) { /* sandbagged firing ledge on the plateau edge */
            for (let d = 12; d < o.w - 8; d += 19)
              circle3(o.x + d, o.y + o.h - 8, tall + 7, 8, (d / 19) % 2 ? "#97855f" : "#847252");
          }
        }
      } else if (o.kind === "sandstone") {
        /* flat-roof desert building with parapet, dome on some, awning */
        box(o.x, o.y, o.w, o.h, 62, "#e0c294", "#c8a878", "#ae9064", { course: 13, vert: 26, speckle: 18, courseCol: "rgba(122,92,58,0.45)" });
        box(o.x - 4, o.y - 4, o.w + 8, o.h + 8, 68, "#d8ba8a", "#bfa070", "#a5855c", { topLines: 22, speckle: 10, courseCol: "rgba(122,92,58,0.4)" });
        if (oi % 3 === 0) {
          circle3(o.x + o.w / 2, o.y + o.h / 2, 71, Math.min(o.w, o.h) * 0.37, "#e8cca0");
          circle3(o.x + o.w / 2, o.y + o.h / 2, 77, Math.min(o.w, o.h) * 0.27, "#eed2a6");
          circle3(o.x + o.w / 2, o.y + o.h / 2, 82, Math.min(o.w, o.h) * 0.15, "#f0d8ae");
          line3([o.x + o.w / 2, o.y + o.h / 2, 84], [o.x + o.w / 2, o.y + o.h / 2, 95], "#8a6c44", 2.6);
        }
        const wins = Math.max(2, Math.floor(o.w / 34));
        for (let i = 0; i < wins; i++) {
          const wx = o.x + 15 + i * ((o.w - 30) / Math.max(1, wins - 1));
          poly3([[wx-6,o.y+o.h+0.5,34],[wx+6,o.y+o.h+0.5,34],[wx+6,o.y+o.h+0.5,52],[wx-6,o.y+o.h+0.5,52]],
            (oi + i) % 3 === 0 && hpFrac > 0.4 ? "#e8b45e" : "#3a3428");
          if (QL > 0) poly3([[wx-9,o.y+o.h+1,54],[wx+9,o.y+o.h+1,54],[wx+11,o.y+o.h+13,46],[wx-11,o.y+o.h+13,46]],
            i % 2 ? "#9c4a38" : "#7a6a4a");
        }
        poly3([[o.x+o.w/2-8,o.y+o.h+0.5,0],[o.x+o.w/2+8,o.y+o.h+0.5,0],
               [o.x+o.w/2+8,o.y+o.h+0.5,30],[o.x+o.w/2-8,o.y+o.h+0.5,30]], "#5a4632");
        if (QL > 0) {
          for (let d = 14; d < o.w - 6; d += 26)
            line3([o.x + d, o.y + o.h + 0.6, 8], [o.x + d, o.y + o.h + 0.6, 60], "rgba(150,118,78,0.45)", 1.8);
          circle3(o.x + o.w - 12, o.y + 12, 70, 9, "rgba(196,158,102,0.7)");
          if (QL === 2) {
            for (let i = 0; i < 3; i++) { /* sun-bleached weathering streaks */
              const wx2 = o.x + 12 + hash2(oi, i * 9) * (o.w - 24);
              poly3([[wx2,o.y+o.h+0.9,58],[wx2+9,o.y+o.h+0.9,58],[wx2+7,o.y+o.h+0.9,14],[wx2+2,o.y+o.h+0.9,14]],
                "rgba(240,222,188,0.4)");
            }
            for (let d = -5; d <= 5; d += 5) /* door planks */
              line3([o.x + o.w / 2 + d, o.y + o.h + 0.9, 2], [o.x + o.w / 2 + d, o.y + o.h + 0.9, 28],
                "rgba(40,30,20,0.6)", 1.6);
            circle3(o.x + 12, o.y + o.h + 8, 7, 6, "#a85a3c"); /* clay pots */
            circle3(o.x + o.w - 13, o.y + o.h + 8, 6, 5, "#96503a");
          }
        }
        if (hpFrac < 0.6) circle3(o.x + o.w * 0.7, o.y + o.h + 1, 42, 13, "rgba(40,32,24,0.5)");
      } else if (o.kind === "warehouse") {
        box(o.x, o.y, o.w, o.h, 52, "#a89a84", "#8a7c66", "#71634f", { vert: 12, speckle: 20, speckleCol: "rgba(138,84,48,0.45)", courseCol: "rgba(70,60,46,0.45)" });
        const whSouth = { pts: [[o.x-5,o.y+o.h+4,52],[o.x+o.w+5,o.y+o.h+4,52],[o.x+o.w-10,o.y+o.h/2,72],[o.x+10,o.y+o.h/2,72]], fill: "#7d7264" };
        const whNorth = { pts: [[o.x+o.w+5,o.y-4,52],[o.x-5,o.y-4,52],[o.x+10,o.y+o.h/2,72],[o.x+o.w-10,o.y+o.h/2,72]], fill: "#8d8272" };
        const whParts = [whSouth, whNorth];
        for (const rp of whParts)
          rp.depth = depthOf(rp.pts.reduce((a2, q) => a2 + q[0], 0) / 4,
                             rp.pts.reduce((a2, q) => a2 + q[1], 0) / 4, 62);
        whParts.sort((a2, b2) => b2.depth - a2.depth);
        for (const rp of whParts) poly3(rp.pts, rp.fill);
        if (QL > 0) for (let d = 16; d < o.w - 8; d += 24)
          line3([o.x + d, o.y + o.h + 0.6, 6], [o.x + d, o.y + o.h + 0.6, 50], "rgba(80,70,56,0.5)", 2);
        poly3([[o.x+o.w/2-22,o.y+o.h+0.6,0],[o.x+o.w/2+22,o.y+o.h+0.6,0],
               [o.x+o.w/2+22,o.y+o.h+0.6,38],[o.x+o.w/2-22,o.y+o.h+0.6,38]], "#4c4438");
        line3([o.x + o.w / 2, o.y + o.h + 0.8, 2], [o.x + o.w / 2, o.y + o.h + 0.8, 36], "rgba(200,190,170,0.6)", 2);
        if (QL > 0) {
          box(o.x + 8, o.y + o.h + 2, 28, 20, 20, "#96733e", "#775a33", "#60492a", { course: 7, vert: 14, courseCol: "rgba(60,42,20,0.55)" });
          box(o.x + o.w - 36, o.y + o.h + 2, 28, 20, 16, "#8a6a3a", "#6e5430", "#59432a", { course: 6, vert: 14, courseCol: "rgba(60,42,20,0.55)" });
          if (QL === 2) {
            for (let d = 18; d < o.w - 10; d += 26) /* corrugated roof seams */
              line3([o.x + d, o.y + o.h + 3, 53], [o.x + d - 4, o.y + o.h / 2, 72], "rgba(66,58,46,0.5)", 1.8);
            for (let i = 0; i < 3; i++) { /* rust weeps down the wall */
              const rx2 = o.x + 14 + hash2(oi * 5, i * 11) * (o.w - 28);
              poly3([[rx2,o.y+o.h+0.9,50],[rx2+8,o.y+o.h+0.9,50],[rx2+6,o.y+o.h+0.9,12],[rx2+2,o.y+o.h+0.9,12]],
                "rgba(146,84,48,0.45)");
            }
            circle3(o.x + o.w - 20, o.y + o.h / 2, 74, 7, "#6e6252"); /* roof vent */
            circle3(o.x + o.w - 20, o.y + o.h / 2, 78, 4.5, "#7d7264");
          }
        }
      } else if (o.kind === "tower") {
        /* watchtower: braced legs, cabin with slit windows, pyramid roof */
        const cx = o.x + o.w / 2, cy = o.y + o.h / 2;
        if (QL > 0) groundEllipse(cx + 16, cy + 12, o.w * 0.62, o.h * 0.4, "rgba(90,66,42,0.32)");
        for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
          line3([cx + sx * o.w * 0.42, cy + sy * o.h * 0.42, 0],
                [cx + sx * o.w * 0.3, cy + sy * o.h * 0.3, 74], "#6e5840", 5.5);
        }
        if (QL > 0) {
          line3([o.x + 4, o.y + o.h - 2, 12], [o.x + o.w - 4, o.y + o.h - 2, 62], "#7d6448", 3);
          line3([o.x + o.w - 4, o.y + o.h - 2, 12], [o.x + 4, o.y + o.h - 2, 62], "#7d6448", 3);
          for (let zz = 10; zz < 70; zz += 13)
            line3([cx - 9, o.y + o.h - 1, zz], [cx + 9, o.y + o.h - 1, zz], "#8a7358", 2.6);
        }
        box(cx - o.w * 0.42, cy - o.h * 0.42, o.w * 0.84, o.h * 0.84, 96, "#c8a878", "#a8895e", "#8f7350", { vert: 9, speckle: 10, courseCol: "rgba(84,62,38,0.5)" });
        poly3([[cx-o.w*0.3,cy+o.h*0.43,80],[cx+o.w*0.3,cy+o.h*0.43,80],
               [cx+o.w*0.3,cy+o.h*0.43,90],[cx-o.w*0.3,cy+o.h*0.43,90]], "#241f18");
        const twParts = [
          { pts: [[cx-o.w*0.52,cy+o.h*0.52,96],[cx+o.w*0.52,cy+o.h*0.52,96],[cx,cy,122]], fill: "#9c5a3c" },
          { pts: [[cx+o.w*0.52,cy-o.h*0.52,96],[cx-o.w*0.52,cy-o.h*0.52,96],[cx,cy,122]], fill: "#aa6844" },
          { pts: [[cx-o.w*0.52,cy-o.h*0.52,96],[cx-o.w*0.52,cy+o.h*0.52,96],[cx,cy,122]], fill: "#8f5136" },
          { pts: [[cx+o.w*0.52,cy+o.h*0.52,96],[cx+o.w*0.52,cy-o.h*0.52,96],[cx,cy,122]], fill: "#a05f3e" },
        ];
        for (const rp of twParts)
          rp.depth = depthOf(rp.pts.reduce((a2, q) => a2 + q[0], 0) / 3,
                             rp.pts.reduce((a2, q) => a2 + q[1], 0) / 3, 105);
        twParts.sort((a2, b2) => b2.depth - a2.depth);
        for (const rp of twParts) poly3(rp.pts, rp.fill);
        if (QL > 0 && (now % 2000) < 260) circle3(cx, cy, 126, 4.5, "#ff5040");
        if (QL === 2) {
          for (let d = -o.w * 0.4; d < o.w * 0.4; d += 10) /* platform planks */
            line3([cx + d, cy - o.h * 0.42, 74.5], [cx + d, cy + o.h * 0.42, 74.5], "rgba(84,62,38,0.55)", 1.8);
          for (let i = 0; i < 6; i++) /* sandbags at the tower foot */
            circle3(o.x + 6 + i * (o.w - 10) / 5, o.y + o.h + 5, 7, 7, i % 2 ? "#97855f" : "#847252");
          circle3(cx + o.w * 0.3, cy + o.h * 0.3, 100, 5.5, "#3c4038"); /* searchlight */
          circle3(cx + o.w * 0.3, cy + o.h * 0.3, 101, 3.4, "#ffe9a8");
        }
      } else if (o.kind === "fueltank") {
        /* explosive refinery fuel tank: banded cylinder + hazard stripe */
        const cx = o.x + o.w / 2, cy = o.y + o.h / 2, R = o.w / 2;
        if (QL > 0) groundEllipse(cx + 16, cy + 12, R * 1.12, R * 0.66, "rgba(90,66,42,0.34)");
        circle3(cx, cy, 7, R, "#8d8272");
        circle3(cx, cy, 15, R * 0.995, "#948874");
        circle3(cx, cy, 23, R * 0.99, "#9c9080");
        circle3(cx, cy, 31, R * 0.985, "#a49884");
        circle3(cx, cy, 39, R * 0.98, "#a89a88");
        circle3(cx, cy, 47, R * 0.97, "#b0a28c");
        circle3(cx, cy, 53, R * 0.94, "#b8aa94");
        circle3(cx, cy, 56, R * 0.82, "#c2b49c");
        circle3(cx, cy, 58, R * 0.55, "#cbbca4");
        if (QL > 0) {
          circle3(cx, cy, 27, R * 1.0, "rgba(196,74,44,0.9)");
          circle3(cx, cy, 30, R * 0.99, "#a49884");
          line3([cx - R * 0.7, cy + R * 0.72, 6], [cx - R * 0.7, cy + R * 0.72, 50], "#6e6252", 4);
          circle3(cx + R * 0.34, cy - R * 0.2, 59, 7, "#7d7264");
          if (QL === 2) {
            for (let zz = 12; zz < 50; zz += 9) /* ladder rungs */
              line3([cx - R * 0.7 - 4, cy + R * 0.72, zz], [cx - R * 0.7 + 4, cy + R * 0.72, zz], "#8a7c66", 2);
            for (let i = 0; i < 4; i++) { /* rust streaks */
              const rx2 = cx - R * 0.5 + i * R * 0.34;
              poly3([[rx2,cy+R*0.92,46],[rx2+7,cy+R*0.92,46],[rx2+5,cy+R*0.92,14],[rx2+2,cy+R*0.92,14]],
                "rgba(150,88,48,0.45)");
            }
            ring3(cx, cy, 57.5, R * 0.8, "rgba(255,244,214,0.5)", 2); /* sunlit top rim */
            for (let i = 0; i < 6; i++) { /* hazard chevrons on the band */
              const hx2 = cx - R * 0.75 + i * R * 0.3;
              line3([hx2, cy + R * 0.94, 24], [hx2 + 7, cy + R * 0.94, 30], "rgba(40,32,24,0.75)", 2.6);
            }
          }
          const c = project([cx, cy + R + 4, 30]);
          if (c && c.depth < 1000) {
            g.fillStyle = "#ffd76a";
            g.font = "800 " + clamp(13 * c.scale, 8, 18) + "px system-ui, sans-serif";
            g.textAlign = "center"; g.textBaseline = "middle";
            g.fillText("⚠ FUEL", c.x, c.y);
          }
        }
        if (hpFrac < 0.65 && QL > 0) {
          const ph = (now / 900 + oi * 0.4) % 1;
          circle3(cx + ph * 14, cy, 60 + ph * 30, 5 + ph * 9, "rgba(70,62,54," + (0.4 * (1 - ph)) + ")");
        }
      } else if (o.kind === "pipeline") {
        /* low pipeline on supports: hard cover you can shoot over the top of */
        const horiz = o.w >= o.h, len = horiz ? o.w : o.h;
        const cx = o.x + o.w / 2, cy = o.y + o.h / 2;
        if (QL > 0) groundEllipse(cx + 10, cy + 8, horiz ? len * 0.52 : 20, horiz ? 20 : len * 0.52, "rgba(90,66,42,0.3)");
        for (let d = 16; d < len; d += 52) {
          const px = horiz ? o.x + d : cx, py = horiz ? cy : o.y + d;
          box(px - 7, py - 7, 14, 14, 13, "#8a7c66", "#71634f", "#5d5142", { course: 7 });
        }
        const a = horiz ? [o.x + 4, cy, 21] : [cx, o.y + 4, 21];
        const b = horiz ? [o.x + o.w - 4, cy, 21] : [cx, o.y + o.h - 4, 21];
        line3(a, b, "#7d7264", 17);
        line3([a[0], a[1], 26], [b[0], b[1], 26], "#9c9080", 9);
        if (QL > 0) {
          for (let d = 40; d < len - 10; d += 64) {
            const px = horiz ? o.x + d : cx, py = horiz ? cy : o.y + d;
            circle3(px, py, 30, 8.5, "#a33b2e");
            circle3(px, py, 34, 4.5, "#c9b896");
            if (QL === 2) {
              line3([px - 7, py, 34], [px + 7, py, 34], "#7d2e24", 2);
              line3([px, py - 7, 34], [px, py + 7, 34], "#7d2e24", 2);
            }
          }
          if (QL === 2) for (let d = 26; d < len - 8; d += 52) { /* flange rings + rust */
            const px = horiz ? o.x + d : cx, py = horiz ? cy : o.y + d;
            circle3(px, py, 21, 10.5, "rgba(96,86,72,0.9)");
            circle3(px, py, 21, 8.6, "#7d7264");
            circle3(px + 6, py + 6, 13, 4.5, "rgba(150,88,48,0.55)");
          }
        }
      } else if (o.kind === "hill" || o.kind === "embankment") {
        const cx = o.x + o.w / 2, cy = o.y + o.h / 2;
        groundEllipse(cx, cy, o.w * 0.52, o.h * 0.52, DESERT ? "#e3c189" : "#6d7f45");
        groundEllipse(cx, cy, o.w * 0.36, o.h * 0.36, DESERT ? "#ecd09c" : "#7d8f4e");
        groundEllipse(cx, cy, o.w * 0.2, o.h * 0.2, DESERT ? "#f2dcab" : "#8a9a58");
      } else if (o.kind === "barrier") {
        box(o.x, o.y, o.w, o.h, 18, "#c9c9be", "#a9a99e", "#8b8b81", { course: 6, speckle: 8 });
      } else if (o.kind === "hedgehog" || o.kind === "teeth") {
        const cx = o.x + o.w / 2, cy = o.y + o.h / 2;
        if (o.kind === "teeth") box(o.x, o.y, o.w, o.h, 14, "#b5b5aa", "#96968c", "#7d7d74", { vert: 18 });
        else {
          line3([cx - 15, cy, 2], [cx + 15, cy, 16], "#5a5a52", 5);
          line3([cx + 15, cy, 2], [cx - 15, cy, 16], "#6e6e64", 5);
          line3([cx, cy - 15, 2], [cx, cy + 15, 16], "#5a5a52", 5);
        }
      } else {
        box(o.x, o.y, o.w, o.h, 62, "#cdbb9c", "#bca982", "#a08d6c", { course: 11, vert: 24, speckle: 18 });
        const wins = Math.max(2, Math.floor(o.w / 36));
        for (let i = 0; i < wins; i++) {
          const wx = o.x + 14 + i * ((o.w - 28) / Math.max(1, wins - 1));
          const lit = (oi + i) % 3 === 0 && hpFrac > 0.4;
          poly3([[wx-7,o.y+o.h+0.5,33],[wx+7,o.y+o.h+0.5,33],[wx+7,o.y+o.h+0.5,51],[wx-7,o.y+o.h+0.5,51]], "#e6dcc4");
          poly3([[wx-5.5,o.y+o.h+0.7,35],[wx+5.5,o.y+o.h+0.7,35],[wx+5.5,o.y+o.h+0.7,49],[wx-5.5,o.y+o.h+0.7,49]],
            lit ? "#e8b45e" : "#2c3442");
          line3([wx, o.y + o.h + 0.9, 35], [wx, o.y + o.h + 0.9, 49], "#e6dcc4", 1.6);
          if (QL > 0) {
            poly3([[wx-11,o.y+o.h+0.6,34],[wx-7.5,o.y+o.h+0.6,34],[wx-7.5,o.y+o.h+0.6,50],[wx-11,o.y+o.h+0.6,50]], "#4c5e3a");
            poly3([[wx+7.5,o.y+o.h+0.6,34],[wx+11,o.y+o.h+0.6,34],[wx+11,o.y+o.h+0.6,50],[wx+7.5,o.y+o.h+0.6,50]], "#4c5e3a");
          }
        }
        if (QL > 0) { /* east-face window */
          poly3([[o.x+o.w+0.5,o.y+o.h/2-6,35],[o.x+o.w+0.5,o.y+o.h/2+6,35],
                 [o.x+o.w+0.5,o.y+o.h/2+6,49],[o.x+o.w+0.5,o.y+o.h/2-6,49]], "#2c3442");
        }
        poly3([[o.x+o.w/2-8,o.y+o.h+0.5,0],[o.x+o.w/2+8,o.y+o.h+0.5,0],
               [o.x+o.w/2+8,o.y+o.h+0.5,30],[o.x+o.w/2-8,o.y+o.h+0.5,30]], "#5a4632");
        circle3(o.x + o.w / 2 + 5, o.y + o.h + 1.2, 15, 1.8, "#c9a84c");
        box(o.x + o.w / 2 - 12, o.y + o.h, 24, 9, 4, "#9c958a", "#7d776c", "#666158", { topLines: 8 });
        const ridgeY = o.y + o.h / 2, ridgeZ = 92, eaveZ = 62;
        const roofParts = [
          { pts: [[o.x-6,o.y+o.h+4,eaveZ],[o.x+o.w+6,o.y+o.h+4,eaveZ],[o.x+o.w-8,ridgeY,ridgeZ],[o.x+8,ridgeY,ridgeZ]],
            fill: hpFrac < 0.4 ? "#6e4034" : "#96503c" },
          { pts: [[o.x+o.w+6,o.y-4,eaveZ],[o.x-6,o.y-4,eaveZ],[o.x+8,ridgeY,ridgeZ],[o.x+o.w-8,ridgeY,ridgeZ]],
            fill: hpFrac < 0.4 ? "#7a483a" : "#a85a42" },
          { pts: [[o.x-6,o.y-4,eaveZ],[o.x-6,o.y+o.h+4,eaveZ],[o.x+8,ridgeY,ridgeZ]], fill: "#cdbb9c" },
          { pts: [[o.x+o.w+6,o.y+o.h+4,eaveZ],[o.x+o.w+6,o.y-4,eaveZ],[o.x+o.w-8,ridgeY,ridgeZ]], fill: "#bca982" },
        ];
        for (const rp of roofParts)
          rp.depth = depthOf(rp.pts.reduce((a2, q) => a2 + q[0], 0) / rp.pts.length,
                             rp.pts.reduce((a2, q) => a2 + q[1], 0) / rp.pts.length, 78);
        roofParts.sort((a2, b2) => b2.depth - a2.depth);
        for (const rp of roofParts) poly3(rp.pts, rp.fill);
        if (QL > 0) for (let t = 0.18; t < 1; t += 0.18) { /* roof tile rows */
          const ty = o.y + o.h + 4 + (ridgeY - o.y - o.h - 4) * t, tz = eaveZ + (ridgeZ - eaveZ) * t;
          line3([o.x - 4 + 12 * t, ty, tz + 0.6], [o.x + o.w + 4 - 12 * t, ty, tz + 0.6], "rgba(70,36,28,0.45)", 1.8);
        }
        if (QL === 2) {
          for (let d = 14; d < o.w - 8; d += 15) /* tile channels down the slope */
            line3([o.x + d, o.y + o.h + 4, eaveZ + 0.6], [o.x + d - 4, ridgeY, ridgeZ + 0.6],
              "rgba(70,36,28,0.32)", 1.5);
          for (let i = 0; i < wins; i++) { /* glass reflection slash */
            const wx = o.x + 14 + i * ((o.w - 28) / Math.max(1, wins - 1));
            line3([wx - 4, o.y + o.h + 1, 37], [wx + 3, o.y + o.h + 1, 47], "rgba(220,236,244,0.55)", 2);
          }
          poly3([[o.x-2,o.y+o.h+0.7,9],[o.x+o.w+2,o.y+o.h+0.7,9],[o.x+o.w+2,o.y+o.h+0.7,0],[o.x-2,o.y+o.h+0.7,0]],
            "rgba(96,88,76,0.65)"); /* stone foundation */
          for (let i = 0; i < 4; i++) /* ivy up the corner */
            circle3(o.x + 5 + (i % 2) * 8, o.y + o.h + 1.2, 12 + i * 11, 5.6,
              i % 2 ? "rgba(66,94,44,0.66)" : "rgba(52,78,36,0.66)");
          circle3(o.x + o.w / 2 - 16, o.y + o.h + 8, 6, 5.5, "#a85a3c");
          circle3(o.x + o.w / 2 + 16, o.y + o.h + 8, 6, 5.5, "#96503a");
        }
        line3([o.x + 8, ridgeY, ridgeZ + 1], [o.x + o.w - 8, ridgeY, ridgeZ + 1], "#7c4434", 4);
        const chX = o.x + o.w - 28, chY = ridgeY - 6;
        /* chimney stack only above the roofline */
        poly3([[chX,chY+12,80],[chX+12,chY+12,80],[chX+12,chY+12,112],[chX,chY+12,112]], "#7d6650");
        poly3([[chX+12,chY,80],[chX+12,chY+12,80],[chX+12,chY+12,112],[chX+12,chY,112]], "#67543f");
        poly3([[chX-1.5,chY-1.5,112],[chX+13.5,chY-1.5,112],[chX+13.5,chY+13.5,112],[chX-1.5,chY+13.5,112]], "#8a7460");
        poly3([[chX+2.5,chY+2.5,112.6],[chX+9.5,chY+2.5,112.6],[chX+9.5,chY+9.5,112.6],[chX+2.5,chY+9.5,112.6]], "#2c2620");
        if (QL > 0 && hpFrac > 0.55) { /* chimney smoke */
          for (let i = 0; i < 3; i++) {
            const ph = ((now / 2400) + i / 3 + oi * 0.37) % 1;
            circle3(chX + 6 + ph * 26, chY + 6 - ph * 7, 114 + ph * 42, 5 + ph * 11,
              "rgba(228,226,218," + (0.4 * (1 - ph)) + ")");
          }
        }
        if (hpFrac < 0.65) { /* battle damage: cracks + scorch */
          line3([o.x + 16, o.y + o.h + 0.8, 56], [o.x + 26, o.y + o.h + 0.8, 38], "rgba(40,34,28,0.8)", 2);
          line3([o.x + 26, o.y + o.h + 0.8, 38], [o.x + 19, o.y + o.h + 0.8, 20], "rgba(40,34,28,0.8)", 2);
          circle3(o.x + o.w * 0.72, o.y + o.h + 1, 44, 13, "rgba(30,26,20,0.5)");
        }
        if (hpFrac < 0.35) { /* holed roof + rubble */
          poly3([[o.x+o.w*0.3,ridgeY+6,86],[o.x+o.w*0.55,ridgeY+6,86],
                 [o.x+o.w*0.5,o.y+o.h-2,68],[o.x+o.w*0.34,o.y+o.h-2,68]], "#241c16");
          circle3(o.x + o.w * 0.4, o.y + o.h + 14, 6, 12, "#6a5c4c");
          circle3(o.x + o.w * 0.58, o.y + o.h + 18, 5, 9, "#584c3e");
        }
      }
      if (hpFrac < 0.8 && o.kind !== "house" && !flat) {
        circle3(o.x + o.w / 2, o.y + o.h / 2, 30,
          Math.min(o.w, 60) * 0.32, "rgba(30,26,20," + (0.45 * (1 - hpFrac)) + ")");
      }
    }, flat ? { depth: 1000000 }
      : { depthX: clamp(camX, o.x, o.x + o.w), depthY: clamp(camY, o.y, o.y + o.h),
          fadeR: Math.min(190, Math.max(o.w, o.h) / 2 + 34), fadeH: OB_H[o.kind] || 30 });
  });
  TREES.forEach((t, ti) => {
    pushItem(t.x, t.y, 40, () => {
      if (DESERT) {
        /* palm: leaning trunk, drooping fronds, coconuts */
        const hpFracP = clamp((G.treeHp[ti] == null ? TREE_HP : G.treeHp[ti]) / TREE_HP, 0, 1);
        if (G.destroyedTrees.has(ti)) {
          line3([t.x,t.y,2],[t.x+38,t.y+14,3],"#7a5c3e",6);
          circle3(t.x+44, t.y+16, 8, t.r * 0.62, "#5d6e3a");
          line3([t.x,t.y,0],[t.x+3,t.y,14],"#8a6a48",7);
          return;
        }
        if (QL > 0) groundEllipse(t.x + 20, t.y + 13, t.r * 1.35, t.r * 0.72, "rgba(120,88,52,0.34)");
        const lean = ((ti * 37) % 10 - 5) * 1.6;
        const swayP = Math.sin(now / 1300 + ti * 1.7) *
          (G.weather === "sandstorm" ? 7 : G.weather === "dust" ? 4.5 : 1.8);
        const topX = t.x + lean + swayP, topY = t.y - 4;
        line3([t.x,t.y,0],[t.x + lean * 0.4,t.y - 2,34],"#8a6a48",6.5);
        line3([t.x + lean * 0.4,t.y - 2,34],[topX,topY,66],"#96754e",5);
        if (QL > 0) for (let zz = 10; zz < 62; zz += 11) {
          const fx = t.x + lean * (zz / 66);
          line3([fx - 4, t.y - zz * 0.05, zz], [fx + 4, t.y - zz * 0.05, zz], "rgba(110,82,52,0.7)", 2.2);
        }
        const fronds = QL === 0 ? 7 : QL === 1 ? 9 : 12;
        const fullP = 0.5 + hpFracP * 0.5;
        for (let i = 0; i < fronds; i++) {
          const a = (i / fronds) * Math.PI * 2 + ti * 0.7;
          const reach = t.r * 1.58 * fullP;
          const mx = topX + Math.cos(a) * reach * 0.55, my = topY + Math.sin(a) * reach * 0.55;
          const ex = topX + Math.cos(a) * reach, ey = topY + Math.sin(a) * reach;
          const col = i % 2 ? "#4e7438" : "#5d8442";
          line3([topX,topY,66],[mx,my,84],col,3.8);
          line3([mx,my,84],[ex,ey,64],col,2.7);
          if (QL === 2) {
            circle3(ex, ey, 65, 3.8, "#6e9a48");
            const px = Math.cos(a + 0.5), py = Math.sin(a + 0.5);
            line3([mx,my,83],[mx + px * reach * 0.3, my + py * reach * 0.3, 72], col, 2.4);
            line3([mx,my,83],[mx - py * reach * 0.3, my + px * reach * 0.3, 72], col, 2.4);
          }
        }
        circle3(topX, topY, 68, 6.8, "#557c3c");
        if (QL > 0) {
          circle3(topX - 6, topY + 3, 60, 4.2, "#7a5c34");
          circle3(topX + 6, topY + 2, 59, 4.2, "#8a6a3e");
          circle3(topX, topY + 7, 58, 4, "#6e5230");
          if (QL === 2) {
            for (let i = 0; i < 6; i++) { /* dead frond skirt */
              const a = (i / 6) * Math.PI * 2 + ti;
              line3([topX, topY, 64], [topX + Math.cos(a) * 15, topY + Math.sin(a) * 15, 46],
                i % 2 ? "#a8894e" : "#96783e", 2.6);
            }
            circle3(topX - 8, topY + 6, 55, 4.6, "#c46a34"); /* date cluster */
            circle3(topX + 8, topY + 5, 54, 4.2, "#b85e2e");
            circle3(topX - 3, topY - 3, 74, 4.8, "#6e9850"); /* sunlit crown heart */
          }
        }
        return;
      }
      if (G.destroyedTrees.has(ti)) {
        line3([t.x,t.y,2],[t.x+34,t.y+12,2],"#4c3a26",6);
        circle3(t.x+40, t.y+14, 8, t.r * 0.7, "#44512e");
        line3([t.x,t.y,0],[t.x,t.y,12],"#5a4630",7);
        return;
      }
      const hpFrac = clamp((G.treeHp[ti] == null ? TREE_HP : G.treeHp[ti]) / TREE_HP, 0, 1);
      if (QL > 0) groundEllipse(t.x + 17, t.y + 11, t.r * 1.25, t.r * 0.72, "rgba(30,38,20,0.34)");
      line3([t.x,t.y,0],[t.x + 2,t.y,48],"#4c3a26",6.5);
      if (QL > 0) line3([t.x - 2.4,t.y,2],[t.x - 0.6,t.y,44],"rgba(150,120,88,0.6)",2); /* bark highlight */
      if (QL > 0) {
        line3([t.x + 1,t.y,34],[t.x - t.r * 0.7,t.y - 4,58],"#54402c",3.6);
        line3([t.x + 1,t.y,38],[t.x + t.r * 0.75,t.y + 3,62],"#54402c",3.6);
        line3([t.x,t.y,2],[t.x - 9,t.y + 6,2],"#3e2f20",4);
        line3([t.x,t.y,2],[t.x + 10,t.y + 5,2],"#3e2f20",4);
      }
      const sway = Math.sin(now / 1500 + ti * 1.7) * (G.weather === "dust" || G.weather === "sandstorm" ? 4.5 : 1.6);
      const full = 0.55 + hpFrac * 0.45;
      circle3(t.x + t.r * 0.3 + sway, t.y + 5, 54, t.r * 0.95 * full, "#2c4422"); /* shadow mass */
      circle3(t.x + sway, t.y, 62, t.r * 1.08 * full, hpFrac < 0.5 ? "#44542a" : "#36502a");
      circle3(t.x - t.r * 0.55 + sway, t.y - 3, 70, t.r * 0.78 * full, "#3f602f");
      circle3(t.x + t.r * 0.58 + sway, t.y + 3, 68, t.r * 0.74 * full, "#38562b");
      if (hpFrac > 0.35) circle3(t.x - t.r * 0.28 + sway, t.y - 2, 80, t.r * 0.72 * full, "#4c6c33");
      if (hpFrac > 0.55) circle3(t.x + t.r * 0.3 + sway, t.y, 84, t.r * 0.55 * full, "#56763a");
      if (hpFrac > 0.65) circle3(t.x - t.r * 0.42 + sway, t.y - 3, 92, t.r * 0.42, "#6b9046");
      if (QL === 2 && hpFrac > 0.4) { /* leaf-cluster speckle, lit NW / dark SE */
        for (let i = 0; i < 12; i++) {
          const a = hash2(ti * 3, i * 7) * Math.PI * 2;
          const rad = t.r * (0.3 + hash2(i, ti) * 0.62) * full;
          const lx = t.x + Math.cos(a) * rad + sway, ly = t.y + Math.sin(a) * rad * 0.6;
          circle3(lx, ly, 70 + hash2(i * 5, ti) * 20, 3.4 + hash2(ti, i) * 3,
            Math.cos(a) < -0.2 ? "#7ba050" : Math.cos(a) > 0.45 ? "#2f4a24" : "#52763a");
        }
      }
    }, { fadeR: t.r + 26, fadeH: 92 });
  });
  /* structures */
  for (const st of G.structures) {
    pushItem(st.x + st.w / 2, st.y + st.h / 2, 30, () => {
      const cx = st.x + st.w / 2, cy = st.y + st.h / 2;
      if (st.hp <= 0) {
        box(st.x + 4, st.y + 4, Math.max(8, st.w - 8), Math.max(8, st.h - 8), 8, "#4c463c", "#3a352c", "#2e2a22", { speckle: 14 });
        circle3(cx, cy, 10, 16, "#5a5348");
        return;
      }
      if (st.kind === "fence") {
        const horiz = st.w >= st.h, len = horiz ? st.w : st.h;
        for (let d = 4; d < len; d += 26) {
          const px = horiz ? st.x + d : cx, py = horiz ? cy : st.y + d;
          line3([px, py, 0], [px, py, 24], "#5d4a34", 5);
          if (QL > 0) line3([px, py, 24], [px + (horiz ? 7 : 0), py + (horiz ? 0 : 7), 17], "#6e5840", 2.4);
        }
        line3([st.x, cy, 19], [st.x + st.w, cy, 19], "#6e5840", 3.2);
        line3([cx, st.y, 19], [cx, st.y + st.h, 19], "#6e5840", 3.2);
        line3([st.x, cy, 10], [st.x + st.w, cy, 10], "#63503a", 2.8);
        line3([cx, st.y, 10], [cx, st.y + st.h, 10], "#63503a", 2.8);
        if (QL === 2) for (let d = 10; d < len - 6; d += 22) { /* barbed-wire glints */
          const px = horiz ? st.x + d : cx, py = horiz ? cy : st.y + d;
          circle3(px, py, 22, 2.2, "rgba(210,214,218,0.8)");
        }
      } else if (st.kind === "radar") {
        box(st.x, st.y, st.w, st.h, 34, "#6f7469", "#585d54", "#484d45", { course: 12, vert: 18, speckle: 12 });
        line3([cx,cy,34],[cx,cy,84],"#3c4038",5.5);
        const sweep = now / 900;
        const dx2 = Math.cos(sweep) * 30, dy2 = Math.sin(sweep) * 30;
        line3([cx,cy,84],[cx + dx2, cy + dy2, 94],"#8a8f84",4.5);
        circle3(cx + dx2, cy + dy2, 94, 13, "#9aa092");
        circle3(cx + dx2 - 3, cy + dy2 - 2, 96, 9.5, "#b2b8a8");
        circle3(cx + dx2, cy + dy2, 96, 8.5, "#6a7064");
        if (QL === 2) line3([cx, cy, 84], [cx + dx2, cy + dy2, 94], "#565c52", 2.2);
        circle3(cx, cy, 88, 6, TEAM_COLORS[st.team]);
        if (QL > 0 && (now % 1600) < 180) circle3(cx, cy, 104, 4, "#ff5040");
      } else if (st.kind === "bunker") {
        box(st.x, st.y, st.w, st.h, 46, "#8b8b81", "#6f6f65", "#595950", { course: 11, vert: 28, speckle: 14 });
        box(st.x - 4, st.y - 4, st.w + 8, st.h + 8, 52, "#7d7d73", "#62625a", "#4f4f47", { topLines: 18 });
        poly3([[cx-16,st.y+st.h+4.6,26],[cx+16,st.y+st.h+4.6,26],[cx+16,st.y+st.h+4.6,36],[cx-16,st.y+st.h+4.6,36]], "#141410");
        circle3(cx, cy, 56, 10, TEAM_COLORS[st.team]);
      } else if (st.kind === "depot") {
        box(st.x, st.y, st.w, st.h, 40, "#857252", "#69573f", "#554631", { course: 10, vert: 16, speckle: 12, courseCol: "rgba(52,40,24,0.5)" });
        if (QL > 0) { /* tarpaulin over the stores */
          poly3([[st.x+4,st.y+st.h+3,40],[st.x+st.w-4,st.y+st.h+3,40],
                 [st.x+st.w-12,cy,50],[st.x+12,cy,50]], "rgba(96,110,72,0.92)");
          if (QL === 2) for (let d = 16; d < st.w - 10; d += 18)
            line3([st.x + d, st.y + st.h + 3, 41], [st.x + d - 3, cy, 50], "rgba(58,70,44,0.55)", 1.8);
        }
        for (let i = 0; i < 3; i++) {
          circle3(st.x + 16 + i * 22, cy, 44, 8.5, "#a33b2e");
          circle3(st.x + 16 + i * 22, cy, 49, 5, "#c9b896");
        }
        if (QL > 0) {
          box(st.x + 8, st.y + st.h - 4, 26, 20, 20, "#8a6a3a", "#6e5430", "#59432a", { course: 7, vert: 13, courseCol: "rgba(60,42,20,0.55)" });
          box(st.x + st.w - 34, st.y + st.h - 4, 26, 20, 16, "#7d6236", "#63502c", "#504026", { course: 6, vert: 13, courseCol: "rgba(60,42,20,0.55)" });
        }
      } else {
        box(st.x, st.y, st.w, st.h, 66, "#948c7a", "#776f5f", "#615a4c", { course: 12, vert: 24, speckle: 14 });
        if (QL > 0) for (let i = 0; i < 4; i++) {
          const wx = st.x + 18 + i * ((st.w - 36) / 3);
          poly3([[wx-6,st.y+st.h+0.6,36],[wx+6,st.y+st.h+0.6,36],[wx+6,st.y+st.h+0.6,52],[wx-6,st.y+st.h+0.6,52]],
            i % 2 ? "#e8b45e" : "#2c3442");
        }
        const hqParts = [
          { pts: [[st.x-5,st.y+st.h+3,66],[st.x+st.w+5,st.y+st.h+3,66],[st.x+st.w-10,cy,96],[st.x+10,cy,96]], fill: "#6e4a3a" },
          { pts: [[st.x+st.w+5,st.y-3,66],[st.x-5,st.y-3,66],[st.x+10,cy,96],[st.x+st.w-10,cy,96]], fill: "#7d5544" },
        ];
        for (const rp of hqParts)
          rp.depth = depthOf(rp.pts.reduce((a2, q) => a2 + q[0], 0) / 4,
                             rp.pts.reduce((a2, q) => a2 + q[1], 0) / 4, 82);
        hqParts.sort((a2, b2) => b2.depth - a2.depth);
        for (const rp of hqParts) poly3(rp.pts, rp.fill);
        if (QL === 2) for (let t = 0.25; t < 1; t += 0.25) {
          const ty = st.y + st.h + 3 + (cy - st.y - st.h - 3) * t, tz = 66 + 30 * t;
          line3([st.x - 3 + 13 * t, ty, tz + 0.6], [st.x + st.w + 3 - 13 * t, ty, tz + 0.6],
            "rgba(52,32,24,0.45)", 1.8);
        }
        line3([cx,cy,96],[cx,cy,142],"#3c4038",4);
        const wave = Math.sin(now / 240) * 4;
        poly3([[cx,cy,142],[cx + 30,cy + wave * 0.4,136 + wave],[cx,cy,128]], TEAM_COLORS[st.team]);
        circle3(cx, cy, 144, 5, "#c9a84c");
      }
      const c = project([cx, cy, st.kind === "command" ? 118 : 78]);
      if (c && c.depth < 1600 && st.kind !== "fence") {
        const frac = clamp(st.hp / st.maxHp, 0, 1);
        g.font = "700 12px system-ui, sans-serif"; g.textAlign = "center";
        g.fillStyle = "rgba(0,0,0,0.55)";
        const label = st.team.toUpperCase() + " " + st.label;
        const w = g.measureText(label).width + 14;
        g.beginPath(); g.roundRect(c.x - w / 2, c.y - 22, w, 17, 5); g.fill();
        g.fillStyle = "#fff"; g.fillText(label, c.x, c.y - 9);
        g.fillStyle = "rgba(0,0,0,0.6)"; g.fillRect(c.x - 30, c.y - 3, 60, 6);
        g.fillStyle = frac > 0.45 ? "#7fbf3f" : frac > 0.22 ? "#e8a33d" : "#d64541";
        g.fillRect(c.x - 29, c.y - 2, 58 * frac, 4);
      }
    }, { depthX: clamp(camX, st.x, st.x + st.w), depthY: clamp(camY, st.y, st.y + st.h),
         fadeR: Math.max(st.w, st.h) / 2 + 30, fadeH: st.kind === "fence" ? 24 : 96 });
  }
  /* trucks */
  for (const tr of G.trucks) {
    pushItem(tr.x, tr.y, 20, () => {
      const a = tr.angle, ca = Math.cos(a), sa = Math.sin(a);
      const local = (pts, z) => pts.map((pt) => [tr.x + pt[0] * ca - pt[1] * sa, tr.y + pt[0] * sa + pt[1] * ca, z]);
      const dead = tr.hp <= 0;
      poly3(local([[-34,-15],[34,-15],[34,15],[-34,15]], 4), "rgba(0,0,0,0.3)");
      const bed = local([[-34,-14],[6,-14],[6,14],[-34,14]], 26);
      const bedBase = local([[-34,-14],[6,-14],[6,14],[-34,14]], 6);
      for (let i = 0; i < 4; i++) {
        const n = (i + 1) % 4;
        poly3([bedBase[i], bedBase[n], bed[n], bed[i]], dead ? "#3a3a36" : "#5d6644");
      }
      poly3(bed, dead ? "#44443e" : "#6d7a4a");
      poly3(local([[6,-13],[30,-13],[36,-6],[36,10],[30,13],[6,13]], 30), dead ? "#3a3a36" : "#4c5e3a");
      poly3(local([[14,-11],[28,-11],[28,11],[14,11]], 34), dead ? "#2c2c2c" : "#2e3440");
      if (QL > 0) {
        for (const wx of [-24, 22]) for (const wy of [-15, 15]) {
          const wp = local([[wx, wy]], 7)[0];
          circle3(wp[0], wp[1], 7, 7, "#24241f");
          circle3(wp[0], wp[1], 7, 3, "#55554c");
        }
        for (let i = 0; i < 4; i++) {
          const rx = -30 + i * 11;
          const r0 = local([[rx, -14]], 27)[0], r1 = local([[rx, 14]], 27)[0];
          line3(r0, r1, "rgba(40,48,30,0.55)", 2.4);
        }
        const h0 = local([[36, -8]], 16)[0], h1 = local([[36, 8]], 16)[0];
        circle3(h0[0], h0[1], 16, 3, dead ? "#444" : "#ffe9a8");
        circle3(h1[0], h1[1], 16, 3, dead ? "#444" : "#ffe9a8");
        if (!dead) { /* canvas tilt over the load bed */
          poly3(local([[-33,-13],[5,-13],[5,13],[-33,13]], 31), "rgba(110,118,84,0.95)");
          for (let i = 0; i < 4; i++) {
            const rx = -29 + i * 10;
            const r0 = local([[rx, -13]], 31.6)[0], r1 = local([[rx, 13]], 31.6)[0];
            line3(r0, r1, "rgba(72,80,54,0.65)", 2.2);
          }
          const gl = local([[18, -9]], 34.5)[0]; /* windscreen glint */
          line3(gl, local([[26, 6]], 34.5)[0], "rgba(220,238,246,0.6)", 2.4);
        }
      }
      circle3(tr.x, tr.y, 44, 6, tr.done ? "#7fbf3f" : "#ffd76a");
      const c = project([tr.x, tr.y, 56]);
      if (c && c.depth < 1500 && !dead) {
        const frac = clamp(tr.hp / tr.maxHp, 0, 1);
        g.fillStyle = "rgba(0,0,0,0.6)"; g.fillRect(c.x - 28, c.y, 56, 6);
        g.fillStyle = frac > 0.45 ? "#7fbf3f" : frac > 0.22 ? "#e8a33d" : "#d64541";
        g.fillRect(c.x - 27, c.y + 1, 54 * frac, 4);
      }
    });
  }
  /* crates, kits, drops, barrels */
  for (const c of G.crates) {
    if (c.state === "carried") continue;
    pushItem(c.x, c.y, 14, () => {
      groundEllipse(c.x, c.y, 34 + Math.sin(now / 300) * 5, 20, "rgba(255,205,80,0.22)");
      box(c.x - 16, c.y - 16, 32, 32, 24, "#d4ac2e", "#a5821f", "#866a18", { course: 8, vert: 16, courseCol: "rgba(90,66,14,0.55)" });
      if (QL > 0) {
        line3([c.x - 16, c.y + 16.6, 12], [c.x + 16, c.y + 16.6, 12], "rgba(90,66,14,0.7)", 2.4);
        line3([c.x, c.y + 16.6, 1], [c.x, c.y + 16.6, 23], "rgba(90,66,14,0.7)", 2.4);
      }
      circle3(c.x, c.y, 34 + Math.sin(now / 300) * 4, 7, "#ffd76a");
    });
  }
  for (const k of G.kits) {
    pushItem(k.x, k.y, 12, () => {
      /* repair station: pad, beam, crate + crosses, tools, floating +HP */
      const bob = Math.sin(now / 380 + k.x) * 2;
      const pulse = 0.5 + 0.5 * Math.sin(now / 380 + k.x);
      groundEllipse(k.x, k.y, 44 + pulse * 7, 26, "rgba(127,220,110,0.22)");
      ring3(k.x, k.y, 2, 27 + pulse * 4, "rgba(127,224,110,0.9)", 3.4);
      const wave = ((now / 1100) + (k.x % 97) / 97) % 1;
      ring3(k.x, k.y, 2, 30 + wave * 24, "rgba(127,224,110," + (0.5 * (1 - wave)) + ")", 2.6);
      line3([k.x, k.y, 4], [k.x, k.y, 96], "rgba(150,240,130,0.4)", 7);
      line3([k.x, k.y, 4], [k.x, k.y, 96], "rgba(200,255,190,0.55)", 2.6);
      box(k.x - 15, k.y - 15, 30, 30, 18 + bob, "#eef0e6", "#c4c8ba", "#a8ac9c", { speckle: 8, speckleCol: "rgba(120,140,110,0.4)" });
      const cTop = project([k.x, k.y, 21 + bob]);
      if (cTop) {
        const s = clamp(9 * cTop.scale, 5, 16);
        g.fillStyle = "#3f9e4d";
        g.fillRect(cTop.x - s * 0.3, cTop.y - s * 0.62, s * 0.6, s * 1.24);
        g.fillRect(cTop.x - s * 0.85, cTop.y - s * 0.22, s * 1.7, s * 0.44);
      }
      /* tools + canister beside the crate */
      circle3(k.x - 22, k.y + 12, 7, 6, "#8a7250");
      line3([k.x + 16, k.y + 14, 3], [k.x + 30, k.y + 20, 3], "#9aa0a4", 3);
      /* beacon + floating +HP cross */
      line3([k.x + 24, k.y - 16, 0], [k.x + 24, k.y - 16, 36], "#6a6e66", 2.4);
      circle3(k.x + 24, k.y - 16, 39, 3.6 + pulse * 1.6, "#8fe063");
      const c = project([k.x, k.y, 66 + Math.sin(now / 400 + k.x) * 5]);
      if (c) {
        const s = clamp(13 * c.scale, 7, 24);
        g.fillStyle = "rgba(110,235,95,0.95)";
        g.fillRect(c.x - s * 0.3, c.y - s, s * 0.6, s * 2);
        g.fillRect(c.x - s, c.y - s * 0.3, s * 2, s * 0.6);
        g.fillStyle = "#eaffea";
        g.fillRect(c.x - s * 0.16, c.y - s * 0.16, s * 0.32, s * 0.32);
      }
    });
  }
  for (const r of G.kitRespawns || []) {
    pushItem(r.x, r.y, 10, () => {
      const remain = Math.max(0, (r.at - now) / 1000);
      ring3(r.x, r.y, 2, 26, "rgba(127,224,110,0.4)", 2.6);
      const prog = clamp(1 - (r.at - now) / Math.max(1, r.at - (r.from || r.at - 14000)), 0, 1);
      for (let i = 0; i < 12; i++) {
        if (i / 12 > prog) break;
        const a = i / 12 * Math.PI * 2;
        circle3(r.x + Math.cos(a) * 30, r.y + Math.sin(a) * 30, 3, 3.2, "rgba(143,224,99,0.9)");
      }
      const c = project([r.x, r.y, 30]);
      if (c && c.depth < 1100) {
        g.fillStyle = "rgba(190,245,170,0.95)";
        g.font = "800 " + clamp(13 * c.scale, 9, 18) + "px system-ui, sans-serif";
        g.textAlign = "center"; g.textBaseline = "middle";
        g.fillText("✚ " + Math.ceil(remain) + "s", c.x, c.y);
      }
    });
  }
  for (const d of G.supplyDrops) {
    pushItem(d.x, d.y, 16, () => {
      groundEllipse(d.x, d.y, 46, 27, "rgba(255,180,90,0.18)");
      box(d.x - 20, d.y - 20, 40, 40, 30, "#96733e", "#775a33", "#60492a", { course: 10, vert: 20, courseCol: "rgba(60,42,20,0.55)" });
      if (QL > 0) {
        line3([d.x - 20, d.y + 20.6, 15], [d.x + 20, d.y + 20.6, 15], "rgba(60,42,20,0.7)", 2.6);
        line3([d.x, d.y + 20.6, 1], [d.x, d.y + 20.6, 29], "rgba(60,42,20,0.7)", 2.6);
        const sway = Math.sin(now / 700 + d.x) * 6;
        circle3(d.x + sway, d.y, 92, 30, "rgba(201,184,150,0.85)");
        circle3(d.x + sway, d.y, 98, 21, "rgba(172,152,116,0.9)");
        line3([d.x + sway - 26, d.y, 84], [d.x - 14, d.y, 32], "rgba(60,52,40,0.8)", 1.8);
        line3([d.x + sway + 26, d.y, 84], [d.x + 14, d.y, 32], "rgba(60,52,40,0.8)", 1.8);
      }
      circle3(d.x, d.y, 48 + Math.sin(now / 260) * 5, 8, "#ffb45a");
      ring3(d.x, d.y, 2, 38, "rgba(255,180,90,0.8)", 3);
    });
  }
  for (const b of G.barrels) {
    if (b.dead) continue;
    pushItem(b.x, b.y, 12, () => {
      if (QL > 0) groundEllipse(b.x + 8, b.y + 6, 17, 9, "rgba(30,34,20,0.32)");
      circle3(b.x, b.y, 9, 11, "#6e3326");
      circle3(b.x, b.y, 15, 10.6, "#8e3a2a");
      circle3(b.x, b.y, 21, 9.8, "#a8452f");
      circle3(b.x, b.y, 24, 8.4, "#b5502f");
      if (QL === 2) {
        circle3(b.x - 4, b.y - 3, 25.5, 3.6, "rgba(255,220,190,0.55)");
        poly3([[b.x+3,b.y+9.5,20],[b.x+8,b.y+9.5,20],[b.x+7,b.y+9.5,6],[b.x+4,b.y+9.5,6]],
          "rgba(120,64,36,0.6)");
      }
      if (QL > 0) {
        circle3(b.x - 3, b.y - 2, 28.5, 3.4, "rgba(232,224,204,0.72)");
        const c = project([b.x, b.y + 12, 17]);
        if (c && c.depth < 900) {
          g.fillStyle = "#f2ead2";
          g.font = "800 " + clamp(9 * c.scale, 6, 13) + "px system-ui, sans-serif";
          g.textAlign = "center"; g.textBaseline = "middle";
          g.fillText("⚠", c.x, c.y);
        }
      }
    });
  }
  /* smoke clouds */
  for (const sm of G.smokes) {
    pushItem(sm.x, sm.y, 30, () => {
      const rr = smokeRadius(sm, now);
      const drift = (now / 90) % 40;
      for (let i = 0; i < 7; i++) {
        const a = i * 0.9 + now / 3200;
        circle3(sm.x + Math.cos(a) * rr * 0.48 + drift * 0.4, sm.y + Math.sin(a) * rr * 0.42,
          30 + (i % 3) * 17, rr * 0.5, i % 2 ? "rgba(196,200,194,0.46)" : "rgba(222,224,216,0.5)");
      }
      circle3(sm.x + drift * 0.4, sm.y, 54, rr * 0.58, "rgba(232,233,226,0.52)");
      circle3(sm.x + drift * 0.4, sm.y, 76, rr * 0.4, "rgba(238,239,234,0.42)");
    });
  }
  for (const gr of G.grenades || []) {
    pushItem(gr.x, gr.y, 40, () => {
      circle3(gr.x, gr.y, gr.z || 36, 4.5, "#3a3d34");
      circle3(gr.tx, gr.ty, 2, 13, "rgba(255,255,255,0.28)");
    });
  }
  /* items + tanks are drawn together below, depth-sorted as one scene,
     so a tank behind a house/hedge/tree is correctly occluded by it */

  /* tanks, depth-sorted (player included) */
  const skin = SKINS.find((s) => s.id === profile.skin) || SKINS[0];
  const drawTankPov = (def, team, x, y, hullA, turretA, opts) => {
    const scale = opts.scale || 1;
    const L = def.hullL * scale, Wd = def.hullW * scale;
    const hl = def.hullL / 2, hw = def.hullW / 2;
    const body = opts.dead ? "#45453f" : (opts.bodyColor || def.color);
    const dark = opts.dead ? "#33332e" : (opts.darkColor || def.dark);
    const ent = opts.ent || null;
    const hpFrac = opts.hpFrac != null ? opts.hpFrac
      : ent && ent.maxHp ? clamp(ent.hp / ent.maxHp, 0, 1) : 1;
    /* motion state from the drive model: per-side tread travel, hull
       pitch under accel/brake, roll in turns (derived if unobserved) */
    let pitch = 0, roll = 0, treadL = 0, treadR = 0;
    if (ent) {
      if (ent.treadL == null) driveObserve(ent, 1 / 60);
      pitch = REDUCED_MOTION ? 0 : (ent.pitch || 0);
      roll = REDUCED_MOTION ? 0 : (ent.roll || 0);
      treadL = ent.treadL || 0; treadR = ent.treadR || 0;
    }
    const lift = pitch * 34 * scale;
    const rollOff = roll * 52;
    const local = (pts, a, z, shrink, offY) => pts.map((pt) => {
      const px = pt[0] * scale * (shrink || 1), py = (pt[1] + (offY || 0)) * scale * (shrink || 1);
      return [x + px * Math.cos(a) - py * Math.sin(a), y + px * Math.sin(a) + py * Math.cos(a), z];
    });
    const localT = (pts, z, shrink) => local(pts, turretA, z, shrink, rollOff);
    const parts = [];
    const addPart = (pts, fill, stroke) => {
      const mx = pts.reduce((sum, q) => sum + q[0], 0) / pts.length;
      const my = pts.reduce((sum, q) => sum + q[1], 0) / pts.length;
      const mz = pts.reduce((sum, q) => sum + q[2], 0) / pts.length;
      parts.push({ depth: depthOf(mx, my, mz), draw: () => poly3(pts, fill, stroke) });
    };
    const addDraw = (pt, draw) => parts.push({ depth: depthOf(pt[0], pt[1], pt[2]), draw });
    const extrude = (pts, a, z0, z1, top, side, offY) => {
      const base = local(pts, a, z0, 1, offY), raised = local(pts, a, z1, 1, offY);
      for (let i = 0; i < pts.length; i++) {
        const n = (i + 1) % pts.length;
        const mx = (pts[i][0] + pts[n][0]) / 2, my = (pts[i][1] + pts[n][1]) / 2;
        const faceAng = a + Math.atan2(my, mx);
        const f = 0.72 + 0.44 * Math.max(0, Math.cos(faceAng - SUN_AZ));
        addPart([base[i], base[n], raised[n], raised[i]], faceTint(side, f));
      }
      addPart(raised, top && top[0] === "#" ? faceTint(top, 1.15) : top);
      return raised;
    };
    /* soft contact shadow, cast south-east away from the sun */
    if (QL > 0) {
      poly3(local([[-hl,-hw-9],[hl,-hw-9],[hl,hw+9],[-hl,hw+9]], hullA, 0.5)
        .map((pt) => [pt[0] + 13 * scale, pt[1] + 9 * scale, pt[2]]), "rgba(28,32,18,0.34)");
    }
    poly3(local([[-hl,-hw-6],[hl,-hw-6],[hl,hw+6],[-hl,hw+6]], hullA, 0.65), "rgba(0,0,0,0.3)");
    /* tracks with animated tread bars + road wheels */
    const wh = WHEELS[def.id] || { n: 6, r: 4 };
    for (const sd of [-1, 1]) {
      const y0 = sd > 0 ? hw : -hw - 10;
      extrude([[-hl, y0], [hl, y0], [hl, y0 + 10], [-hl, y0 + 10]],
        hullA, 0, 11 * scale, opts.dead ? "#2c2c2c" : "#2f2f2a", "#20201d");
      if (QL > 0) {
        const treadSide = sd < 0 ? treadL : treadR;
        const phase = ((-treadSide % 7) + 7) % 7; /* bars march rearward as track advances */
        for (let tx = -hl + phase; tx < hl - 1; tx += 7) {
          const a = local([[tx, y0 + 0.8]], hullA, 11.6 * scale)[0];
          const b = local([[tx, y0 + 9.2]], hullA, 11.6 * scale)[0];
          addDraw(a, () => line3(a, b, "rgba(0,0,0,0.6)", 2.2 * scale));
        }
        for (let i = 0; i < wh.n; i++) {
          const wx = -hl + 7 + (i * (def.hullL - 14)) / Math.max(1, wh.n - 1);
          const wp = local([[wx, sd * (hw + 5)]], hullA, 6 * scale)[0];
          const spin = -(sd < 0 ? treadL : treadR) / Math.max(1, wh.r);
          addDraw(wp, () => {
            circle3(wp[0], wp[1], 6 * scale, wh.r * scale, opts.dead ? "#33332e" : "#4c4c44");
            circle3(wp[0], wp[1], 6.4 * scale, wh.r * 0.45 * scale, "#2a2a26");
            for (let sp2 = 0; sp2 < 3; sp2++) {
              const a2 = spin + sp2 * Math.PI * 2 / 3;
              const tip = local([[wx + Math.cos(a2) * wh.r * 0.85,
                sd * (hw + 5) + Math.sin(a2) * wh.r * 0.85]], hullA, 6.8 * scale)[0];
              line3([wp[0], wp[1], 6.8 * scale], tip, "rgba(210,208,196,0.75)", 1.7 * scale);
            }
          });
        }
        /* mudguard strip */
        extrude([[-hl + 2, sd > 0 ? hw - 1 : -hw - 3], [hl - 2, sd > 0 ? hw - 1 : -hw - 3],
                 [hl - 2, sd > 0 ? hw + 2 : -hw], [-hl + 2, sd > 0 ? hw + 2 : -hw]],
          hullA, 11 * scale, 13.5 * scale, dark, dark);
      }
    }
    /* hull + deck details */
    extrude(hullPoly(def), hullA, 4 * scale, (17 + lift / scale) * scale, body, dark);
    if (QL > 0 && !opts.dead) { /* dust film + mud spatter on the deck, sun rim on the hull edge */
      const dustCol = DESERT ? "rgba(222,192,140,0.4)" : "rgba(104,88,58,0.42)";
      for (let i = 0; i < 7; i++) {
        const sx2 = -hl + 6 + hash2(def.hullL, i * 7.3) * (def.hullL - 12);
        const sy2 = (hash2(i * 3.9, def.hullW) - 0.5) * (def.hullW - 10);
        const dp = local([[sx2, sy2]], hullA, 17.95 * scale + lift)[0];
        addDraw(dp, () => circle3(dp[0], dp[1], 17.95 * scale + lift, (3.4 + hash2(i, 4) * 4) * scale, dustCol));
      }
      const rim0 = local([[-hl + 4, -hw + 1.5]], hullA, 18 * scale + lift)[0];
      const rim1 = local([[hl - 8, -hw + 1.5]], hullA, 18 * scale + lift)[0];
      addDraw(rim0, () => line3(rim0, rim1, "rgba(255,244,205,0.4)", 1.9 * scale));
      for (const sd of [-1, 1]) { /* mud caked on the track tops */
        for (let i = 0; i < 5; i++) {
          const mx = -hl + 8 + i * (def.hullL - 16) / 4;
          const mp = local([[mx, sd * (hw + 5)]], hullA, 12.2 * scale)[0];
          addDraw(mp, () => circle3(mp[0], mp[1], 12.2 * scale, 4.4 * scale,
            DESERT ? "rgba(206,172,118,0.65)" : "rgba(92,72,46,0.65)"));
        }
      }
    }
    const deckZ = 17.6 * scale + lift;
    addPart(local([[-hl+4,-hw+5],[-hl+19,-hw+5],[-hl+19,hw-5],[-hl+4,hw-5]], hullA, deckZ), dark);
    if (QL > 0) { /* engine grilles + exhausts */
      for (let i = 0; i < 3; i++) {
        addPart(local([[-hl+6+i*4.6,-hw+7],[-hl+8.6+i*4.6,-hw+7],[-hl+8.6+i*4.6,hw-7],[-hl+6+i*4.6,hw-7]], hullA, deckZ + 0.5),
          "rgba(18,18,16,0.75)");
      }
      for (const sd of [-1, 1]) {
        const e0 = local([[-hl+2, sd * (hw - 6)]], hullA, 14 * scale)[0];
        const e1 = local([[-hl-5, sd * (hw - 6)]], hullA, 15 * scale)[0];
        addDraw(e0, () => line3(e0, e1, "#3a3a36", 3.4 * scale));
      }
      /* headlights + tow cable + stowage */
      for (const sd of [-1, 1]) {
        const hp2 = local([[hl - 4, sd * (hw - 6)]], hullA, deckZ)[0];
        addDraw(hp2, () => circle3(hp2[0], hp2[1], deckZ, 2.6 * scale, opts.dead ? "#555" : "#ffe9a8"));
      }
      const tc0 = local([[-hl + 8, hw - 2.5]], hullA, deckZ)[0];
      const tc1 = local([[hl - 12, hw - 2.5]], hullA, deckZ)[0];
      addDraw(tc0, () => line3(tc0, tc1, "rgba(40,40,38,0.85)", 1.9 * scale));
      addPart(local([[-hl+21,-hw+3],[-hl+31,-hw+3],[-hl+31,-hw+10],[-hl+21,-hw+10]], hullA, deckZ + 2.4 * scale), dark);
      addPart(local([[hl-26,hw-10],[hl-17,hw-10],[hl-17,hw-3],[hl-26,hw-3]], hullA, deckZ + 2.4 * scale), dark);
    }
    addPart(local([[hl-17,-hw+4],[hl-10,-hw+4],[hl-10,hw-4],[hl-17,hw-4]], hullA, deckZ),
      opts.color || TEAM_COLORS[team]);
    if ((def.id === "panzer4" || def.id === "tiger") && !opts.dead) {
      for (const sd of [-1, 1]) { /* side skirts */
        const y0 = sd > 0 ? hw - 0.5 : -hw - 3.5;
        extrude([[-hl+3, y0], [hl-3, y0], [hl-3, y0+4], [-hl+3, y0+4]],
          hullA, 8 * scale, 19 * scale, dark, dark);
      }
      for (const spot of [[-16,-8],[4,9],[18,-6],[-4,-11],[10,2]]) {
        const c = local([spot], hullA, deckZ + 0.6)[0];
        addDraw(c, () => circle3(c[0], c[1], deckZ + 0.6, 8 * scale, "rgba(74,92,52,0.72)"));
      }
      for (const spot of [[-8,7],[14,8]]) {
        const c = local([spot], hullA, deckZ + 0.7)[0];
        addDraw(c, () => circle3(c[0], c[1], deckZ + 0.7, 6 * scale, "rgba(122,82,52,0.6)"));
      }
    }
    if (def.id === "t34" || def.id === "is2") {
      for (const dy of [-hw / 2, hw / 2]) { /* rear fuel drums */
        extrude([[-hl-3, dy-5],[-hl+6, dy-5],[-hl+6, dy+5],[-hl-3, dy+5]],
          hullA, 6 * scale, 16 * scale, opts.dead ? "#3a3a36" : "#3d4c2e", "#2e3c24");
      }
    }
    /* barrel with recoil, mantlet, muzzle brake, highlight */
    const rec = ent && ent.recoilAt ? Math.exp(-(now - ent.recoilAt) / 95) : 0;
    const barrelZ = 26 * scale + lift * 1.35;
    const shift = -8.5 * rec;
    const bBase = localT([[shift, 0]], barrelZ)[0];
    const bTip = localT([[def.barrel + 6 + shift, 0]], barrelZ)[0];
    const bw = (def.id === "is2" || def.id === "tiger" ? 5.4 : 4.1) * scale;
    addDraw(bTip, () => {
      line3(bBase, bTip, opts.dead ? "#333" : "#33362c", bw);
      const h0 = localT([[shift + 4, 0]], barrelZ + bw * 0.42)[0];
      const h1 = localT([[def.barrel + shift, 0]], barrelZ + bw * 0.42)[0];
      line3(h0, h1, "rgba(255,244,205,0.28)", bw * 0.34);
    });
    if (["panzer4","tiger","is2","cromwell"].includes(def.id)) {
      const m0 = localT([[def.barrel - 4 + shift, 0]], barrelZ)[0];
      addDraw(m0, () => {
        line3(m0, bTip, opts.dead ? "#2a2a2a" : "#24261e", 7.6 * scale);
        if (QL > 0) for (const off of [-2.6, 0, 2.6]) {
          const s0 = localT([[def.barrel + 1 + shift, off]], barrelZ)[0];
          const s1 = localT([[def.barrel + 5 + shift, off]], barrelZ)[0];
          line3(s0, s1, "rgba(0,0,0,0.75)", 1.7 * scale);
        }
      });
    }
    if (["sherman","t34","is2"].includes(def.id) && QL > 0) { /* fume extractor */
      const fp = localT([[def.barrel * 0.62 + shift, 0]], barrelZ)[0];
      addDraw(fp, () => circle3(fp[0], fp[1], barrelZ, bw * 0.95, opts.dead ? "#2e2e2e" : "#3c3f34"));
    }
    extrude([[def.turretR * 0.55, -6], [def.turretR * 0.55 + 9, -5],
             [def.turretR * 0.55 + 9, 5], [def.turretR * 0.55, 6]],
      turretA, 19 * scale + lift, 30 * scale + lift * 1.3, dark, dark, rollOff);
    /* turret */
    extrude(turretPoly(def), turretA, 17 * scale + lift, 31 * scale + lift * 1.35, body, dark, rollOff);
    const roofZ = 31.6 * scale + lift * 1.35;
    addPart(localT(turretPoly(def), roofZ, 0.88), "rgba(0,0,0,0)", opts.color || TEAM_COLORS[team]);
    if (QL > 0 && !opts.dead) { /* turret panel lines + dust */
      for (const off of [-0.45, 0.45]) {
        const pl0 = localT([[-def.turretR * 0.7, def.turretR * off]], roofZ + 0.3)[0];
        const pl1 = localT([[def.turretR * 0.7, def.turretR * off]], roofZ + 0.3)[0];
        addDraw(pl0, () => line3(pl0, pl1, "rgba(24,26,20,0.45)", 1.6 * scale));
      }
      for (let i = 0; i < 4; i++) {
        const dp = localT([[(hash2(i * 6.1, def.turretR) - 0.5) * def.turretR * 1.3,
          (hash2(def.turretR, i * 4.7) - 0.5) * def.turretR * 1.1]], roofZ + 0.35)[0];
        addDraw(dp, () => circle3(dp[0], dp[1], roofZ + 0.35, 3.6 * scale,
          DESERT ? "rgba(222,192,140,0.38)" : "rgba(104,88,58,0.36)"));
      }
    }
    if (QL > 0 && !opts.dead) { /* sun glint across the roof */
      const glint = [];
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2;
        glint.push([-2 + Math.cos(a) * def.turretR * 0.72, -def.turretR * 0.34 + Math.sin(a) * def.turretR * 0.26]);
      }
      addPart(localT(glint, roofZ + 0.4), "rgba(255,244,205,0.15)");
    }
    const cupola = localT([[-3, -def.turretR * 0.32]], 33 * scale + lift * 1.35)[0];
    addDraw(cupola, () => {
      circle3(cupola[0], cupola[1], 33 * scale + lift * 1.35, 5 * scale, dark);
      circle3(cupola[0], cupola[1], 34.4 * scale + lift * 1.35, 3.4 * scale, shade(dark, 1.25));
    });
    if (QL > 0) {
      const hatch = localT([[2, def.turretR * 0.42]], roofZ + 0.5)[0];
      addDraw(hatch, () => circle3(hatch[0], hatch[1], roofZ + 0.5, 3.6 * scale, shade(dark, 1.1)));
      /* roof MG + ammo box */
      const mg0 = localT([[-6, -def.turretR * 0.32]], 35 * scale + lift * 1.35)[0];
      const mg1 = localT([[11, -def.turretR * 0.32]], 35.6 * scale + lift * 1.35)[0];
      addDraw(mg1, () => {
        line3(mg0, mg1, "#22241e", 2.1 * scale);
        circle3(mg0[0], mg0[1], 34 * scale + lift * 1.35, 2.8 * scale, "#3a3d33");
      });
      /* whip antenna, swaying with speed */
      if (!opts.dead) {
        const aBase = localT([[-def.turretR * 0.8, def.turretR * 0.52]], roofZ)[0];
        const sway = Math.sin(now / 420 + x * 0.01) * (2 + Math.min(7, (ent ? ent._spd : 0) * 0.03));
        const aTip = [aBase[0] - Math.cos(turretA) * 13 * scale - Math.sin(turretA) * sway,
                      aBase[1] - Math.sin(turretA) * 13 * scale + Math.cos(turretA) * sway,
                      roofZ + 54 * scale];
        addDraw(aTip, () => line3(aBase, aTip, "rgba(26,26,24,0.85)", 1.15 * scale));
      }
      /* rear stowage bin */
      extrude([[-def.turretR * 1.28, -def.turretR * 0.55], [-def.turretR * 0.95, -def.turretR * 0.55],
               [-def.turretR * 0.95, def.turretR * 0.55], [-def.turretR * 1.28, def.turretR * 0.55]],
        turretA, 20 * scale + lift, 29 * scale + lift * 1.3, dark, dark, rollOff);
    }
    if (!opts.dead && (def.id === "sherman" || def.id === "t34" || def.id === "is2")) {
      const star = [];
      for (let i = 0; i < 10; i++) {
        const a = -Math.PI / 2 + (i * Math.PI) / 5, rr2 = i % 2 === 0 ? 6.4 : 2.7;
        star.push([3 + Math.cos(a) * rr2, Math.sin(a) * rr2]);
      }
      addPart(localT(star, roofZ + 0.6),
        def.id === "sherman" ? "rgba(245,245,240,0.92)" : "rgba(190,50,40,0.95)");
    }
    if (!opts.dead && (def.id === "panzer4" || def.id === "tiger")) {
      addPart(localT([[0.4,-5.4],[3.6,-5.4],[3.6,6.6],[0.4,6.6]], roofZ + 0.6), "rgba(240,238,230,0.9)");
      addPart(localT([[-4,0],[8,0],[8,3.2],[-4,3.2]], roofZ + 0.65), "rgba(240,238,230,0.9)");
      addPart(localT([[1.2,-4.4],[2.8,-4.4],[2.8,5.6],[1.2,5.6]], roofZ + 0.75), "rgba(28,28,28,0.92)");
      addPart(localT([[-3,0.8],[7,0.8],[7,2.4],[-3,2.4]], roofZ + 0.8), "rgba(28,28,28,0.92)");
      for (const spot of [[4,6],[-7,-4]]) {
        const c = localT([spot], roofZ + 0.5)[0];
        addDraw(c, () => circle3(c[0], c[1], roofZ + 0.5, 6.4 * scale, "rgba(122,82,52,0.5)"));
      }
    }
    if (!opts.dead && def.id === "cromwell") {
      const c = localT([[2, 0]], roofZ + 0.6)[0];
      addDraw(c, () => {
        circle3(c[0], c[1], roofZ + 0.6, 6 * scale, "#2e4a7a");
        circle3(c[0], c[1], roofZ + 0.8, 4 * scale, "#e8e4d8");
        circle3(c[0], c[1], roofZ + 1, 2 * scale, "#b03a30");
      });
    }
    if (opts.boss && !opts.dead) {
      const rear = local([[-hl + 6, 0]], hullA, 24 * scale)[0];
      const pulse = 0.6 + 0.4 * Math.sin(now / 160);
      addDraw(rear, () => {
        circle3(rear[0], rear[1], 24 * scale, 20 * scale, "rgba(255,120,40," + (0.35 * pulse) + ")");
        circle3(rear[0], rear[1], 26 * scale, 11 * scale, "rgba(255,170,60," + pulse + ")");
      });
    }
    parts.sort((a, b) => b.depth - a.depth);
    for (const part of parts) part.draw();
    /* damage smoke / fire, burning wrecks */
    const seedOff = (ent && ent.seed ? ent.seed : (x % 7));
    if (!opts.dead && hpFrac < 0.5 && QL > 0) {
      const sev = 1 - hpFrac / 0.5;
      for (let i = 0; i < 3; i++) {
        const ph = ((now / (1500 - sev * 600)) + i / 3 + seedOff * 0.13) % 1;
        circle3(x - Math.cos(hullA) * 14 * scale + ph * 20, y - Math.sin(hullA) * 14 * scale - ph * 6,
          (34 + ph * 58) * scale, (5 + ph * 13) * scale,
          "rgba(52,50,46," + (0.42 * sev * (1 - ph)) + ")");
      }
      if (hpFrac < 0.28) {
        for (let i = 0; i < 3; i++) {
          const fl = 0.75 + 0.45 * Math.sin(now / 68 + i * 2.1 + seedOff);
          circle3(x + (i - 1) * 9 * scale, y + ((i * 7) % 9 - 4) * scale, 36 * scale,
            7.5 * fl * scale, i === 1 ? "rgba(255,214,106,0.85)" : "rgba(242,110,40,0.8)");
        }
      }
    }
    if (opts.dead && QL > 0) {
      const burn = ent && ent.respawnIn != null ? clamp(ent.respawnIn / 4, 0.25, 1) : 0.7;
      for (let i = 0; i < 4; i++) {
        const fl = 0.7 + 0.5 * Math.sin(now / 74 + i * 1.9 + seedOff * 3);
        circle3(x + (i - 1.5) * 10 * scale, y + ((i * 11) % 13 - 6) * scale, 34 * scale,
          9 * fl * burn * scale, i % 2 ? "rgba(255,170,60,0.82)" : "rgba(226,84,32,0.82)");
      }
      for (let i = 0; i < 3; i++) {
        const ph = ((now / 2100) + i / 3 + seedOff * 0.21) % 1;
        circle3(x + ph * 30, y - ph * 9, (42 + ph * 86) * scale, (8 + ph * 18) * scale,
          "rgba(44,42,40," + (0.4 * burn * (1 - ph)) + ")");
      }
    }
    /* spawn shield */
    if (opts.shield && !opts.dead) {
      ring3(x, y, 6, 44 * scale, "rgba(120,200,255,0.8)", 3);
      ring3(x, y, 34 * scale, 37 * scale, "rgba(120,200,255,0.45)", 2);
    }
    if (opts.carrying && !opts.dead) {
      circle3(x, y, 52 * scale, 9, "#ffd76a");
    }
    /* name + hp: deferred so plates stay readable above objects */
    if ((opts.name || opts.hpFrac != null) && !opts.dead) plateDraws.push(() => {
      const c = project([x, y, 58 * scale]);
      if (c && c.depth < 1700) {
        g.textAlign = "center"; g.textBaseline = "middle";
        if (opts.name) {
          g.font = "700 13px system-ui, sans-serif";
          const w = g.measureText(opts.name).width + 12;
          g.fillStyle = "rgba(0,0,0,0.55)";
          g.beginPath(); g.roundRect(c.x - w / 2, c.y - 18, w, 17, 5); g.fill();
          g.fillStyle = opts.ally ? "#b7dd8f" : "#fff";
          g.fillText(opts.name, c.x, c.y - 9);
        }
        if (opts.hpFrac != null) {
          const frac = clamp(opts.hpFrac, 0, 1), w = 46;
          g.fillStyle = "rgba(0,0,0,0.55)"; g.fillRect(c.x - w / 2, c.y + 1, w, 5);
          g.fillStyle = frac > 0.45 ? "#7fbf3f" : frac > 0.22 ? "#e8a33d" : "#d64541";
          g.fillRect(c.x - w / 2 + 1, c.y + 2, (w - 2) * frac, 3);
        }
      }
    });
  };
  const tankDraws = [];
  const plateDraws = [];
  for (const b of G.bots) {
    if (b.eliminated && b.hp <= 0) continue;
    const d = depthOf(b.x, b.y, 20);
    if (d < -80 || d > viewDist) continue;
    const concealed = !mpAllyView(b) && dist2(p.x, p.y, b.x, b.y) > 170 &&
      (b.hidden || inSmoke(b.x, b.y));
    tankDraws.push({ depth: d, draw: () => drawTankPov(b.def, b.team, b.x, b.y, b.hull, b.turret, {
      name: b.hp > 0 && !concealed ? b.name + (b.boss || b.human || MP.active ? "" : " · " + b.personality) : undefined,
      hpFrac: b.hp > 0 && !concealed ? b.hp / b.maxHp : undefined,
      dead: b.hp <= 0, scale: b.boss ? 1 : b.scale, boss: b.boss,
      shield: now < b.protectUntil, carrying: b.carrying, color: b.color,
      ally: mpAllyView(b), ent: b,
    })});
  }
  tankDraws.push({ depth: depthOf(p.x, p.y, 20), draw: () => drawTankPov(G.tank, G.team, p.x, p.y, p.hull, p.turret, {
    dead: p.dead, isPlayer: true, bodyColor: skin.color, darkColor: skin.dark,
    color: MP.active ? mpLocalColor() : undefined, ent: p,
    shield: now < p.protectUntil, carrying: G.playerCarrying,
  })});
  const sceneDraws = items.concat(tankDraws);
  sceneDraws.sort((a, b) => b.depth - a.depth);
  for (const t of sceneDraws) t.draw();
  for (const plate of plateDraws) plate();

  /* shells: glowing tracers with whizz trails */
  for (const sh of G.shells) {
    const a = [sh.x - sh.vx * 0.05, sh.y - sh.vy * 0.05, 26];
    const b = [sh.x, sh.y, 26];
    const col = sh.ammo === "special" ? "#c9a8ff" : sh.track ? "#ff7a3c" :
      sh.ammo === "smoke" ? "#e8e8e0" : sh.ammo === "he" ? "#ff9a3c" : "#ffe9a8";
    line3(a, b, sh.ammo === "smoke" ? "rgba(220,220,210,0.35)" : "rgba(255,180,80,0.4)", 7.5);
    line3([sh.x - sh.vx * 0.032, sh.y - sh.vy * 0.032, 26], b, col, 3.4);
    circle3(sh.x, sh.y, 26, 4.6, "rgba(255,220,150,0.55)");
    circle3(sh.x, sh.y, 26, 2.7, "#fff8e0");
  }
  /* typed particles: fire (additive), smoke, sparks, dirt, dust, leaves */
  for (const pt of G.particles) {
    if (pt.delay && pt.life < pt.delay) continue;
    const t01 = clamp((pt.life - (pt.delay || 0)) / Math.max(0.05, pt.maxLife), 0, 1);
    const pr = project([pt.x, pt.y, pt.z || 16]);
    if (!pr || pr.depth > viewDist) continue;
    if (pt.kind === "spark") {
      const tail = project([pt.x - pt.vx * 0.03, pt.y - pt.vy * 0.03, (pt.z || 16) - (pt.vz || 0) * 0.03]);
      g.globalAlpha = 1 - t01;
      g.strokeStyle = pt.color; g.lineWidth = Math.max(1, 1.9 * pr.scale);
      g.beginPath(); g.moveTo(pr.x, pr.y);
      if (tail) g.lineTo(tail.x, tail.y); else g.lineTo(pr.x + 3, pr.y + 3);
      g.stroke();
      g.globalAlpha = 1;
      continue;
    }
    let radius, alpha;
    if (pt.kind === "smoke" || pt.kind === "dust" || pt.kind === "exhaust") {
      radius = pt.size * (0.65 + t01 * 1.5);
      alpha = Math.min(1, t01 * 6) * (1 - t01) * 0.92;
    } else if (pt.kind === "fire") {
      radius = pt.size * (1.25 - t01 * 0.75);
      alpha = 1 - t01 * t01;
    } else if (pt.kind === "trail") {
      radius = pt.size * (1 + t01 * 1.6);
      alpha = (1 - t01) * 0.8;
    } else {
      radius = pt.size * (1 - t01 * 0.35);
      alpha = 1 - t01 * 0.55;
    }
    g.globalAlpha = clamp(alpha, 0, 1);
    if (pt.kind === "fire") g.globalCompositeOperation = "lighter";
    g.fillStyle = pt.color;
    g.beginPath();
    g.arc(pr.x, pr.y, Math.max(0.8, radius * pr.scale), 0, Math.PI * 2);
    g.fill();
    if (pt.kind === "fire") {
      g.fillStyle = "rgba(255,240,200,0.75)";
      g.beginPath();
      g.arc(pr.x, pr.y, Math.max(0.6, radius * 0.45 * pr.scale), 0, Math.PI * 2);
      g.fill();
      g.globalCompositeOperation = "source-over";
    }
    g.globalAlpha = 1;
  }
  /* muzzle + blast flashes (additive, screen-space star) */
  for (const fl of G.flashes) {
    const age = now - fl.at;
    const lifeMs = fl.kind === "blast" ? 190 : 95;
    if (age > lifeMs) continue;
    const c = project([fl.x, fl.y, fl.z || 27]);
    if (!c) continue;
    const ahead = project([fl.x + Math.cos(fl.angle) * 40, fl.y + Math.sin(fl.angle) * 40, fl.z || 27]);
    const screenAng = ahead ? Math.atan2(ahead.y - c.y, ahead.x - c.x) : 0;
    const fade = 1 - age / lifeMs;
    const R = (fl.kind === "blast" ? 66 : 40) * fl.scale * c.scale * (0.7 + fade * 0.5);
    g.save();
    g.globalCompositeOperation = "lighter";
    const glow = g.createRadialGradient(c.x, c.y, 1, c.x, c.y, R * 1.7);
    glow.addColorStop(0, "rgba(255,246,214," + (0.95 * fade) + ")");
    glow.addColorStop(0.35, "rgba(255,178,84," + (0.62 * fade) + ")");
    glow.addColorStop(1, "rgba(255,120,40,0)");
    g.fillStyle = glow;
    g.beginPath(); g.arc(c.x, c.y, R * 1.7, 0, Math.PI * 2); g.fill();
    g.translate(c.x, c.y); g.rotate(screenAng);
    g.fillStyle = "rgba(255,226,160," + (0.92 * fade) + ")";
    g.beginPath();
    const spikes = fl.kind === "blast" ? 9 : 6;
    for (let i = 0; i < spikes * 2; i++) {
      const a = (i / (spikes * 2)) * Math.PI * 2;
      const rr = i % 2 === 0 ? R * (i === 0 ? 1.55 : 1) : R * 0.34;
      const px = Math.cos(a) * rr, py = Math.sin(a) * rr * 0.72;
      if (i === 0) g.moveTo(px, py); else g.lineTo(px, py);
    }
    g.closePath(); g.fill();
    g.fillStyle = "rgba(255,252,240," + fade + ")";
    g.beginPath(); g.arc(0, 0, R * 0.3, 0, Math.PI * 2); g.fill();
    g.restore();
  }
  G.flashes = G.flashes.filter((fl) => now - fl.at < 220);
  G.shockwaves = G.shockwaves.filter((sw) => now - sw.at < 900);
  g.textAlign = "center"; g.textBaseline = "middle";
  for (const ft of G.floatTexts) {
    const c = project([ft.x, ft.y, 64]);
    if (!c) continue;
    const remain = (ft.until - now) / 1300;
    g.font = "800 16px system-ui, sans-serif";
    g.globalAlpha = clamp(remain, 0, 1);
    g.fillStyle = "rgba(0,0,0,0.55)";
    g.fillText(ft.text, c.x + 1, c.y - (1 - remain) * 26 + 1);
    g.fillStyle = ft.color;
    g.fillText(ft.text, c.x, c.y - (1 - remain) * 26);
    g.globalAlpha = 1;
  }
  /* weather overlays */
  if (G.weather === "fog") {
    const fogGrad = g.createLinearGradient(0, horizonY - 60, 0, H);
    fogGrad.addColorStop(0, "rgba(200,205,196,0.88)");
    fogGrad.addColorStop(0.55, "rgba(200,205,196,0.42)");
    fogGrad.addColorStop(1, "rgba(200,205,196,0.12)");
    g.fillStyle = fogGrad;
    g.fillRect(0, Math.max(0, horizonY - 60), W, H);
    if (QL > 0) { /* drifting fog banks */
      for (let i = 0; i < 6; i++) {
        const span = W + 520;
        const fx = (((i * 431 + now * 0.014) % span) + span) % span - 260;
        const fy = horizonY + 40 + (i % 3) * (H - horizonY) * 0.22;
        const fg = g.createRadialGradient(fx, fy, 8, fx, fy, 230);
        fg.addColorStop(0, "rgba(222,226,216,0.34)");
        fg.addColorStop(1, "rgba(222,226,216,0)");
        g.fillStyle = fg;
        g.beginPath(); g.ellipse(fx, fy, 230, 52, 0, 0, Math.PI * 2); g.fill();
      }
    }
  }
  if (G.weather === "rain") {
    const drops = QL === 2 ? 150 : QL === 1 ? 95 : 45;
    g.strokeStyle = "rgba(190,212,228,0.52)"; g.lineWidth = 1.4; g.lineCap = "round";
    g.beginPath();
    for (let i = 0; i < drops; i++) {
      const rx = ((i * 173 + now * 0.42) % (W + 60)) - 30;
      const ry = ((i * 241 + now * 1.05) % (H + 40)) - 20;
      g.moveTo(rx, ry); g.lineTo(rx - 5, ry + 18);
    }
    g.stroke();
    if (QL > 0) { /* splashes near the ground plane */
      g.strokeStyle = "rgba(205,226,238,0.5)"; g.lineWidth = 1.3;
      for (let i = 0; i < 26; i++) {
        const ph = ((now / 620) + i * 0.37) % 1;
        const sx2 = (i * 337) % W, sy2 = H * 0.62 + ((i * 197) % Math.max(40, H * 0.34));
        g.globalAlpha = (1 - ph) * 0.75;
        g.beginPath(); g.ellipse(sx2, sy2, 3 + ph * 11, 1.2 + ph * 3.6, 0, 0, Math.PI * 2); g.stroke();
      }
      g.globalAlpha = 1;
    }
    const sheen = g.createLinearGradient(0, horizonY, 0, H);
    sheen.addColorStop(0, "rgba(120,150,170,0.05)");
    sheen.addColorStop(1, "rgba(90,118,140,0.22)");
    g.fillStyle = sheen; g.fillRect(0, 0, W, H);
  }
  if (G.weather === "dust" || G.weather === "sandstorm") {
    const storm = G.weather === "sandstorm";
    const grains = (QL === 2 ? 130 : QL === 1 ? 80 : 36) * (storm ? 2 : 1);
    g.strokeStyle = storm ? "rgba(226,192,138,0.72)" : "rgba(222,192,140,0.5)";
    g.lineWidth = storm ? 2.1 : 1.6; g.lineCap = "round";
    g.beginPath();
    for (let i = 0; i < grains; i++) {
      const speed = storm ? 1.9 : 1.15;
      const rx = (((i * 211 + now * speed) % (W + 90)) + W + 90) % (W + 90) - 45;
      const ry = ((i * 167 + Math.sin(now / 500 + i) * 26) % (H + 30) + H + 30) % (H + 30) - 15;
      g.moveTo(rx, ry); g.lineTo(rx + (storm ? 30 : 17), ry + 3);
    }
    g.stroke();
    if (storm && QL > 0) { /* rolling sand walls */
      for (let i = 0; i < 5; i++) {
        const span = W + 560;
        const fx = (((i * 463 + now * 0.32) % span) + span) % span - 280;
        const fy = horizonY + 30 + (i % 3) * (H - horizonY) * 0.26;
        const fg = g.createRadialGradient(fx, fy, 10, fx, fy, 260);
        fg.addColorStop(0, "rgba(216,178,120,0.4)");
        fg.addColorStop(1, "rgba(216,178,120,0)");
        g.fillStyle = fg;
        g.beginPath(); g.ellipse(fx, fy, 260, 64, 0, 0, Math.PI * 2); g.fill();
      }
    }
    const wash = g.createLinearGradient(0, horizonY - 40, 0, H);
    wash.addColorStop(0, storm ? "rgba(198,158,100,0.52)" : "rgba(196,160,105,0.17)");
    wash.addColorStop(1, storm ? "rgba(198,158,100,0.3)" : "rgba(196,160,105,0.17)");
    g.fillStyle = wash;
    g.fillRect(0, 0, W, H);
  }
  /* per-map colour grade: Normandy golden-overcast, Desert bleached glare */
  if (QL > 0) {
    const grade = g.createLinearGradient(0, 0, 0, H);
    if (DESERT) {
      grade.addColorStop(0, "rgba(255,236,196,0.10)");
      grade.addColorStop(0.55, "rgba(255,226,178,0.04)");
      grade.addColorStop(1, "rgba(196,148,92,0.10)");
    } else if (G.weather === "rain" || G.weather === "fog") {
      grade.addColorStop(0, "rgba(150,170,190,0.08)");
      grade.addColorStop(1, "rgba(70,86,96,0.12)");
    } else {
      grade.addColorStop(0, "rgba(255,240,204,0.09)");
      grade.addColorStop(0.55, "rgba(255,232,190,0.03)");
      grade.addColorStop(1, "rgba(84,96,58,0.10)");
    }
    g.fillStyle = grade; g.fillRect(0, 0, W, H);
    if (DESERT && G.weather === "clear" && QL === 2 && !REDUCED_MOTION && horizonY > 40) {
      /* heat shimmer: wavy translucent bands hugging the horizon */
      g.strokeStyle = "rgba(255,248,226,0.16)"; g.lineWidth = 5; g.lineCap = "round";
      for (let band = 0; band < 3; band++) {
        g.beginPath();
        for (let x = 0; x <= W; x += 46) {
          const y = horizonY + 8 + band * 15 + Math.sin(x * 0.02 + now / 240 + band * 2.1) * 3.4;
          if (x === 0) g.moveTo(x, y); else g.lineTo(x, y);
        }
        g.stroke();
      }
    }
    const vg0 = g.createRadialGradient(W/2, H/2, Math.min(W,H)*0.46, W/2, H/2, Math.max(W,H)*0.8);
    vg0.addColorStop(0, "rgba(20,18,12,0)");
    vg0.addColorStop(1, DESERT ? "rgba(64,44,22,0.2)" : "rgba(18,22,14,0.22)");
    g.fillStyle = vg0; g.fillRect(0, 0, W, H);
  }
  /* film grain (optional) */
  if (settings.filmGrain && QL > 0 && !REDUCED_MOTION) {
    const vg = g.createRadialGradient(W/2, H/2, Math.min(W,H)*0.42, W/2, H/2, Math.max(W,H)*0.78);
    vg.addColorStop(0, "rgba(24,20,12,0)");
    vg.addColorStop(1, "rgba(24,20,12,0.34)");
    g.fillStyle = vg; g.fillRect(0, 0, W, H);
    if (!drawBattle._grain) {
      const gc = document.createElement("canvas"); gc.width = gc.height = 128;
      const gg = gc.getContext("2d");
      const img = gg.createImageData(128, 128);
      for (let i = 0; i < img.data.length; i += 4) {
        const v = 118 + Math.random() * 120;
        img.data[i] = img.data[i+1] = img.data[i+2] = v; img.data[i+3] = 255;
      }
      gg.putImageData(img, 0, 0);
      drawBattle._grain = gc;
    }
    g.save();
    g.globalAlpha = QL === 2 ? 0.055 : 0.038;
    g.globalCompositeOperation = "overlay";
    const ox = -Math.floor(Math.random() * 128), oy = -Math.floor(Math.random() * 128);
    for (let gx = ox; gx < W; gx += 128) for (let gy = oy; gy < H; gy += 128) {
      g.drawImage(drawBattle._grain, gx, gy);
    }
    g.restore();
  }
  /* low-hp pulse + fresh-hit damage flash + hit direction */
  const hpFrac = p.maxHp ? p.hp / p.maxHp : 1;
  const dmgFlash = clamp((G.dmgFlashUntil - now) / 420, 0, 1);
  if (!p.dead && (hpFrac < 0.35 || dmgFlash > 0)) {
    const pulse = hpFrac < 0.35 ? 0.42 * (1 - hpFrac / 0.35) * (0.82 + 0.18 * Math.sin(now / 260)) : 0;
    const v = g.createRadialGradient(W/2, H/2, Math.min(W,H)*0.32, W/2, H/2, Math.max(W,H)*0.74);
    v.addColorStop(0, "rgba(165,22,10,0)");
    v.addColorStop(1, "rgba(165,22,10," + clamp(pulse + dmgFlash * 0.4, 0, 0.62) + ")");
    g.fillStyle = v; g.fillRect(0, 0, W, H);
  }
  if (!p.dead && now < G.hitDirUntil) {
    const rel = angleDiff(G.chaseAngle, G.hitDirAngle);
    const screenAng = -Math.PI / 2 + rel;
    const fade = clamp((G.hitDirUntil - now) / 1500, 0, 1);
    const R = Math.min(W, H) * 0.215;
    g.save();
    g.strokeStyle = G.hitCrit ? "rgba(255,92,48," + (0.95 * fade) + ")" : "rgba(255,64,48," + (0.85 * fade) + ")";
    g.lineWidth = G.hitCrit ? 8 : 6; g.lineCap = "round";
    g.beginPath(); g.arc(W/2, H/2, R, screenAng - 0.52, screenAng + 0.52); g.stroke();
    const cxp = W/2 + Math.cos(screenAng) * (R + 17), cyp = H/2 + Math.sin(screenAng) * (R + 17);
    g.fillStyle = g.strokeStyle;
    g.beginPath();
    g.moveTo(cxp + Math.cos(screenAng) * 11, cyp + Math.sin(screenAng) * 11);
    g.lineTo(cxp + Math.cos(screenAng + 2.5) * 9, cyp + Math.sin(screenAng + 2.5) * 9);
    g.lineTo(cxp + Math.cos(screenAng - 2.5) * 9, cyp + Math.sin(screenAng - 2.5) * 9);
    g.closePath(); g.fill();
    g.restore();
  }
  /* crosshair + aim readout */
  if (!p.dead && !G.endState) {
    const aimX = p.x + Math.cos(p.turret) * G.aimDist;
    const aimY = p.y + Math.sin(p.turret) * G.aimDist;
    const c = project([aimX, aimY, 20]);
    if (c) {
      const locked = !!G.lockTarget;
      const col = locked ? "#ff5040" : "rgba(255,255,255,0.92)";
      const R = locked ? 17 : 21;
      g.strokeStyle = col; g.lineWidth = 2.4;
      g.beginPath(); g.arc(c.x, c.y, R, 0, Math.PI * 2); g.stroke();
      g.beginPath();
      g.moveTo(c.x - R - 12, c.y); g.lineTo(c.x - R + 4, c.y);
      g.moveTo(c.x + R - 4, c.y); g.lineTo(c.x + R + 12, c.y);
      g.moveTo(c.x, c.y - R - 12); g.lineTo(c.x, c.y - R + 4);
      g.moveTo(c.x, c.y + R - 4); g.lineTo(c.x, c.y + R + 12);
      g.stroke();
      g.fillStyle = col;
      g.beginPath(); g.arc(c.x, c.y, 2.4, 0, Math.PI * 2); g.fill();
      /* reload arc */
      const reloadFrac = 1 - p.reload / RELOAD_SECONDS;
      if (reloadFrac < 1) {
        g.strokeStyle = "#ffb45a"; g.lineWidth = 3.4;
        g.beginPath(); g.arc(c.x, c.y, R + 7, -Math.PI / 2, -Math.PI / 2 + reloadFrac * Math.PI * 2); g.stroke();
      }
      g.font = "800 13px system-ui, sans-serif"; g.textAlign = "center";
      const label = locked
        ? (Math.abs(G.lockTarget.diff) < 0.035 ? "🔒 LOCKED · " : "◎ TARGET · ") + G.lockTarget.name
        : "";
      if (label) {
        g.fillStyle = "rgba(0,0,0,0.55)";
        const w = g.measureText(label).width + 16;
        g.beginPath(); g.roundRect(c.x - w / 2, c.y - R - 34, w, 20, 6); g.fill();
        g.fillStyle = "#ff8a7a";
        g.fillText(label, c.x, c.y - R - 24);
      }
      g.fillStyle = "rgba(0,0,0,0.5)";
      const rangeLabel = Math.round(G.aimDist / 10) + " m · " + G.ammoType.toUpperCase();
      const rw = g.measureText(rangeLabel).width + 14;
      g.beginPath(); g.roundRect(c.x - rw / 2, c.y + R + 14, rw, 19, 6); g.fill();
      g.fillStyle = "#fff";
      g.fillText(rangeLabel, c.x, c.y + R + 24);
      if (now < G.hitMarkerUntil) {
        g.strokeStyle = G.hitMarkerKill ? "#ff5040" : "#ffd76a";
        g.lineWidth = 3.4;
        const s = 11;
        g.beginPath();
        g.moveTo(c.x - s, c.y - s); g.lineTo(c.x - 4, c.y - 4);
        g.moveTo(c.x + s, c.y - s); g.lineTo(c.x + 4, c.y - 4);
        g.moveTo(c.x - s, c.y + s); g.lineTo(c.x - 4, c.y + 4);
        g.moveTo(c.x + s, c.y + s); g.lineTo(c.x + 4, c.y + 4);
        g.stroke();
      }
    }
  }
  if (p.dead && !G.endState) {
    g.fillStyle = "rgba(10,10,12,0.45)";
    g.fillRect(0, 0, W, H);
    g.fillStyle = "#fff";
    g.font = "800 " + clamp(W * 0.045, 24, 44) + "px 'Arial Narrow', sans-serif";
    g.textAlign = "center";
    g.fillText(p.deathCause === "crater" ? "☠ INTO THE CRATER" : "TANK KNOCKED OUT", W / 2, H * 0.4);
    g.font = "600 18px system-ui, sans-serif";
    g.fillText(G.mode === "boss" ? "Lives left: " + G.bossLives + " — respawning in " + Math.max(0, Math.min(99, p.respawnIn)).toFixed(1) + "s"
      : "Respawning in " + Math.max(0, Math.min(99, p.respawnIn)).toFixed(1) + "s", W / 2, H * 0.4 + 40);
  }
}

/* ---------- 2D overlay over the 3D scene: nameplates, crosshair,
   hit direction, weather streaks, float text (same info as 2D mode) ---------- */
function drawGlOverlay(now) {
  const g = ctx, p = G.player;
  if (!p) return;
  const dpr = qualityDpr(), W = G.size.w, H = G.size.h;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);
  const project = (x, y, z) => GL3D.project(x, y, z);
  /* nameplates + hp bars */
  g.textAlign = "center";
  for (const b of G.bots) {
    if (b.hp <= 0) continue;
    const ally = mpAllyView(b);
    const concealed = !ally && dist2(p.x, p.y, b.x, b.y) > 170 &&
      (b.hidden || inSmoke(b.x, b.y));
    if (concealed) continue;
    const c = project(b.x, b.y, elevationAt(b.x, b.y) + 52 * (b.scale || 1));
    if (!c || c.x < -60 || c.x > W + 60 || c.y < -40 || c.y > H + 40) continue;
    const frac = clamp(b.hp / b.maxHp, 0, 1);
    g.font = "700 12.5px system-ui, sans-serif";
    const name = b.name || "";
    if (name) {
      const w = g.measureText(name).width + 12;
      g.fillStyle = "rgba(10,12,10,0.55)";
      g.beginPath(); g.roundRect(c.x - w / 2, c.y - 24, w, 17, 4); g.fill();
      g.fillStyle = ally ? "#b7dd8f" : "#fff";
      g.fillText(name, c.x, c.y - 12);
    }
    const bw = 48;
    g.fillStyle = "rgba(0,0,0,0.6)"; g.fillRect(c.x - bw / 2 - 1, c.y - 5, bw + 2, 6);
    g.fillStyle = ally ? "#7fbf3f" : frac > 0.45 ? "#d64541" : "#ff7a3c";
    g.fillRect(c.x - bw / 2, c.y - 4, bw * frac, 4);
    if (b.carrying) { g.font = "15px system-ui"; g.fillText("💰", c.x, c.y - 30); }
    if (b.trackBroken) {
      g.font = "800 14px system-ui, sans-serif";
      g.fillStyle = "#ffb45a";
      g.fillText(b.repairing ? "🔧 " + Math.round(clamp(b.repairT / TAC.repairSecs, 0, 1) * 100) + "%" : "⛓✕",
        c.x, c.y - 32);
      if (b.repairing) {
        g.strokeStyle = "rgba(0,0,0,0.6)"; g.lineWidth = 4;
        g.beginPath(); g.arc(c.x, c.y + 18, 13, 0, Math.PI * 2); g.stroke();
        g.strokeStyle = "#a8e063"; g.lineWidth = 3;
        g.beginPath();
        g.arc(c.x, c.y + 18, 13, -Math.PI / 2,
          -Math.PI / 2 + clamp(b.repairT / TAC.repairSecs, 0, 1) * Math.PI * 2);
        g.stroke();
      }
    }
    if (G.lockTarget && G.lockTarget.id === b.id) {
      const bw2 = 34, bh2 = 30, by2 = c.y + 26, bl = 11;
      g.strokeStyle = "#ff5040"; g.lineWidth = 2.6; g.lineCap = "round";
      g.beginPath();
      for (const [sx2, sy2] of [[-1,-1],[1,-1],[-1,1],[1,1]]) {
        g.moveTo(c.x + sx2*bw2, by2 + sy2*bh2 - sy2*bl);
        g.lineTo(c.x + sx2*bw2, by2 + sy2*bh2);
        g.lineTo(c.x + sx2*bw2 - sx2*bl, by2 + sy2*bh2);
      }
      g.stroke();
    }
  }
  { /* crater danger marker */
    const c = project(CRATER.x, CRATER.y, elevationAt(CRATER.x, CRATER.y) + 78);
    if (c && dist2(p.x, p.y, CRATER.x, CRATER.y) < 1150) {
      g.font = "800 17px system-ui, sans-serif"; g.textAlign = "center";
      g.strokeStyle = "rgba(0,0,0,0.65)"; g.lineWidth = 3.4;
      g.strokeText("☠ CRATER", c.x, c.y);
      g.fillStyle = "#ffb45a";
      g.fillText("☠ CRATER", c.x, c.y);
    }
  }
  /* objective markers: zones / trucks / structures */
  g.font = "800 13px system-ui, sans-serif";
  ZONES.forEach((z, i) => {
    const c = project(z.x, z.y, elevationAt(z.x, z.y) + 66);
    if (!c) return;
    const st = G.zoneState[i];
    g.fillStyle = st && st.owner ? TEAM_COLORS[st.owner] : "#f2ead2";
    g.strokeStyle = "rgba(0,0,0,0.6)"; g.lineWidth = 3;
    g.strokeText(z.id, c.x, c.y); g.fillText(z.id, c.x, c.y);
  });
  for (const tr of G.trucks) {
    if (tr.hp <= 0) continue;
    const c = project(tr.x, tr.y, elevationAt(tr.x, tr.y) + 52);
    if (!c) continue;
    g.fillStyle = tr.done ? "#7fbf3f" : "#ffd76a";
    g.fillText("🚚", c.x, c.y);
  }
  /* float texts */
  for (const ft of G.floatTexts) {
    const remain = clamp((ft.until - now) / 1400, 0, 1);
    const c = project(ft.x, ft.y, elevationAt(ft.x, ft.y) + 46);
    if (!c) continue;
    g.font = "800 " + (ft.size || 15) + "px system-ui, sans-serif";
    g.fillStyle = "rgba(0,0,0,0.65)";
    g.fillText(ft.text, c.x + 1, c.y - (1 - remain) * 26 + 1);
    g.fillStyle = ft.color || "#fff";
    g.fillText(ft.text, c.x, c.y - (1 - remain) * 26);
  }
  /* weather streaks */
  if (G.weather === "rain" && qualityLevel() > 0) {
    g.strokeStyle = "rgba(190,215,230,0.4)"; g.lineWidth = 1.2;
    g.beginPath();
    const drops = qualityLevel() === 2 ? 130 : 70;
    for (let i = 0; i < drops; i++) {
      const x = ((i * 173 + now * 0.55) % (W + 60)) - 30;
      const y = ((i * 311 + now * 1.15) % (H + 40)) - 20;
      g.moveTo(x, y); g.lineTo(x - 4, y + 15);
    }
    g.stroke();
  } else if ((G.weather === "sandstorm" || G.weather === "dust") && qualityLevel() > 0) {
    g.fillStyle = G.weather === "sandstorm" ? "rgba(216,178,120,0.5)" : "rgba(216,190,145,0.38)";
    const grains = qualityLevel() === 2 ? 110 : 55;
    for (let i = 0; i < grains; i++) {
      const x = ((i * 197 + now * (G.weather === "sandstorm" ? 0.9 : 0.45)) % (W + 80)) - 40;
      const y = ((i * 271 + Math.sin(now / 500 + i) * 26) % H + H) % H;
      g.fillRect(x, y, 9 + (i % 5) * 3, 1.8);
    }
  }
  /* film grain */
  if (settings.filmGrain && qualityLevel() > 0) {
    g.fillStyle = "rgba(255,250,235,0.05)";
    for (let i = 0; i < 90; i++) g.fillRect(Math.random() * W, Math.random() * H, 1.4, 1.4);
    g.fillStyle = "rgba(0,0,0,0.06)";
    for (let i = 0; i < 90; i++) g.fillRect(Math.random() * W, Math.random() * H, 1.4, 1.4);
  }
  /* low-hp pulse + damage flash + hit direction */
  const hpFrac = p.maxHp ? p.hp / p.maxHp : 1;
  const dmgFlash = clamp((G.dmgFlashUntil - now) / 420, 0, 1);
  if (!p.dead && (hpFrac < 0.35 || dmgFlash > 0)) {
    const pulse = hpFrac < 0.35 ? 0.42 * (1 - hpFrac / 0.35) * (0.82 + 0.18 * Math.sin(now / 260)) : 0;
    const v = g.createRadialGradient(W/2, H/2, Math.min(W,H)*0.32, W/2, H/2, Math.max(W,H)*0.74);
    v.addColorStop(0, "rgba(165,22,10,0)");
    v.addColorStop(1, "rgba(165,22,10," + clamp(pulse + dmgFlash * 0.4, 0, 0.62) + ")");
    g.fillStyle = v; g.fillRect(0, 0, W, H);
  }
  if (!p.dead && now < G.hitDirUntil) {
    const rel = angleDiff(G.chaseAngle, G.hitDirAngle);
    const screenAng = -Math.PI / 2 + rel;
    const fade = clamp((G.hitDirUntil - now) / 1500, 0, 1);
    const R = Math.min(W, H) * 0.215;
    g.save();
    g.strokeStyle = G.hitCrit ? "rgba(255,92,48," + (0.95 * fade) + ")" : "rgba(255,64,48," + (0.85 * fade) + ")";
    g.lineWidth = G.hitCrit ? 8 : 6; g.lineCap = "round";
    g.beginPath(); g.arc(W/2, H/2, R, screenAng - 0.52, screenAng + 0.52); g.stroke();
    g.restore();
  }
  /* crosshair + aim readout (reference-style reticle) */
  if (!p.dead && !G.endState) {
    const aimX = p.x + Math.cos(p.turret) * G.aimDist;
    const aimY = p.y + Math.sin(p.turret) * G.aimDist;
    const c = project(aimX, aimY, elevationAt(aimX, aimY) + 18);
    if (c) {
      const locked = !!G.lockTarget;
      const col = locked ? "#ff5040" : "rgba(255,255,255,0.94)";
      const R = locked ? 16 : 20;
      g.strokeStyle = "rgba(0,0,0,0.55)"; g.lineWidth = 4.4;
      g.beginPath(); g.arc(c.x, c.y, R, 0, Math.PI * 2); g.stroke();
      g.strokeStyle = col; g.lineWidth = 2.2;
      g.beginPath(); g.arc(c.x, c.y, R, 0, Math.PI * 2); g.stroke();
      g.beginPath();
      g.moveTo(c.x - R - 13, c.y); g.lineTo(c.x - R + 5, c.y);
      g.moveTo(c.x + R - 5, c.y); g.lineTo(c.x + R + 13, c.y);
      g.moveTo(c.x, c.y - R - 13); g.lineTo(c.x, c.y - R + 5);
      g.moveTo(c.x, c.y + R - 5); g.lineTo(c.x, c.y + R + 13);
      g.stroke();
      /* penetration arc hint (green = good angle, like the reference) */
      if (locked) {
        g.strokeStyle = "#69d84f"; g.lineWidth = 3;
        g.beginPath(); g.arc(c.x, c.y, R + 6, Math.PI * 0.65, Math.PI * 1.35); g.stroke();
      }
      g.fillStyle = col;
      g.beginPath(); g.arc(c.x, c.y, 2.4, 0, Math.PI * 2); g.fill();
      const reloadFrac = 1 - p.reload / RELOAD_SECONDS;
      if (reloadFrac < 1) {
        g.strokeStyle = "#ffb45a"; g.lineWidth = 3.4;
        g.beginPath(); g.arc(c.x, c.y, R + 11, -Math.PI / 2, -Math.PI / 2 + reloadFrac * Math.PI * 2); g.stroke();
      }
      g.font = "800 13px system-ui, sans-serif"; g.textAlign = "center";
      const label = locked
        ? (Math.abs(G.lockTarget.diff) < 0.035 ? "🔒 LOCKED · " : "◎ TARGET · ") + G.lockTarget.name
        : "";
      if (label) {
        g.fillStyle = "rgba(0,0,0,0.55)";
        const w = g.measureText(label).width + 16;
        g.beginPath(); g.roundRect(c.x - w / 2, c.y - R - 36, w, 20, 6); g.fill();
        g.fillStyle = "#ff8a7a";
        g.fillText(label, c.x, c.y - R - 26);
      }
      g.fillStyle = "rgba(0,0,0,0.5)";
      const rangeLabel = Math.round(G.aimDist / 10) + " m · " +
        (G.ammoType === "special" ? "🟣 AP-X" : G.ammoType.toUpperCase()) +
        (p.trackArmed ? " · ⛓ TRACK" : "") +
        (elevationAt(p.x, p.y) > 9 ? " · ⛰ high ground" : hullDownFactor(p.x, p.y, aimX, aimY) < 1 ? " · hull-down" : "");
      const rw = g.measureText(rangeLabel).width + 14;
      g.beginPath(); g.roundRect(c.x - rw / 2, c.y + R + 15, rw, 19, 6); g.fill();
      g.fillStyle = "#fff";
      g.fillText(rangeLabel, c.x, c.y + R + 25);
      if (now < G.hitMarkerUntil) {
        g.strokeStyle = G.hitMarkerKill ? "#ff5040" : "#ffd76a";
        g.lineWidth = 3.4;
        const s = 11;
        g.beginPath();
        g.moveTo(c.x - s, c.y - s); g.lineTo(c.x - 4, c.y - 4);
        g.moveTo(c.x + s, c.y - s); g.lineTo(c.x + 4, c.y - 4);
        g.moveTo(c.x - s, c.y + s); g.lineTo(c.x - 4, c.y + 4);
        g.moveTo(c.x + s, c.y + s); g.lineTo(c.x + 4, c.y + 4);
        g.stroke();
      }
    }
  }
  if (p.dead && !G.endState) {
    g.fillStyle = "rgba(10,10,12,0.45)";
    g.fillRect(0, 0, W, H);
    g.fillStyle = "#fff";
    g.font = "800 " + clamp(W * 0.045, 24, 44) + "px 'Arial Narrow', sans-serif";
    g.textAlign = "center";
    g.fillText(p.deathCause === "crater" ? "☠ INTO THE CRATER" : "TANK KNOCKED OUT", W / 2, H * 0.4);
    g.font = "600 18px system-ui, sans-serif";
    g.fillText(G.mode === "boss" ? "Lives left: " + G.bossLives + " — respawning in " + Math.max(0, Math.min(99, p.respawnIn)).toFixed(1) + "s"
      : "Respawning in " + Math.max(0, Math.min(99, p.respawnIn)).toFixed(1) + "s", W / 2, H * 0.4 + 40);
  }
}
/* battle rendering dispatcher: WebGL 3D first, 2D renderer as fallback */
function drawBattle(now) {
  let drew3d = false;
  try { drew3d = GL3D.draw(now); } catch (e) {
    if (!drawBattle._glLogged) { drawBattle._glLogged = true; console.warn("3D renderer error, falling back to 2D:", e); }
    drew3d = false;
  }
  const glc = $("glCanvas");
  if (drew3d) {
    if (glc.style.display !== "block") glc.style.display = "block";
    drawGlOverlay(now);
  } else {
    if (glc.style.display !== "none") glc.style.display = "none";
    drawBattle2D(now);
  }
}
