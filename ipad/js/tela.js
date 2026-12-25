// tela.js - desenha no WebGL2 as listas que web/desenho.c prepara. Um programa só para tudo: o combinador de cores do N64 é
// escolhido por números, então não há engasgo compilando programas no meio do jogo.
const VS = `#version 300 es
layout(location=0) in vec4 aPos;
layout(location=1) in vec2 aSt;
layout(location=2) in vec4 aCor;
out vec2 vSt; out vec4 vCor;
void main() { gl_Position = aPos; vSt = aSt; vCor = aCor; }`;

const FS = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
in vec2 vSt; in vec4 vCor;
uniform sampler2D uTex;
uniform uint uBand; uniform int uMist;
uniform ivec4 uCor, uAlfa;
uniform vec4 uPrim, uEnv, uNevoa, uBlend, uEscala; uniform float uLod;
uniform ivec2 uLimite, uMasc, uEspelha; uniform vec2 uOrigem;
out vec4 sai;
int dobra(int p, int limite, int masc, int espelha) {
  if (limite >= 0) p = clamp(p, 0, limite);
  if (masc > 0) {
    if (espelha != 0 && ((p >> masc) & 1) != 0) p = ~p;
    p &= (1 << masc) - 1;
  }
  return p;
}
vec4 ponto(ivec2 p) {
  vec4 c = texelFetch(uTex, ivec2(dobra(p.x, uLimite.x, uMasc.x, uEspelha.x), dobra(p.y, uLimite.y, uMasc.y, uEspelha.y)), 0);
  if ((uBand & 256u) != 0u) c.rgb *= c.a;
  return c;
}
vec4 textura() {
  vec2 st = vSt - uOrigem;
  ivec2 p = ivec2(floor(st));
  vec4 r;
  if ((uBand & 32u) == 0u) r = ponto(p);
  else {
    // o filtro do N64 usa 3 pontos, não 4
    vec2 f = st - vec2(p);
    vec4 a = ponto(p + ivec2(1, 0)), b = ponto(p + ivec2(0, 1));
    if (f.x + f.y < 1.0) { vec4 o = ponto(p); r = o + (a - o) * f.x + (b - o) * f.y; }
    else { vec4 o = ponto(p + ivec2(1, 1)); r = o + (b - o) * (1.0 - f.x) + (a - o) * (1.0 - f.y); }
  }
  if ((uBand & 256u) != 0u && r.a > 0.0) r.rgb /= r.a;
  return r;
}
vec3 escolheCor(int q, vec4 t, vec4 cor) {
  switch (q) {
    case 1: case 2: return t.rgb;
    case 3: return uPrim.rgb;
    case 4: return cor.rgb;
    case 5: return uEnv.rgb;
    case 6: return vec3(1.0);
    default: return vec3(0.0);
  }
}
vec3 escolheC(int q, vec4 t, vec4 cor) {
  switch (q) {
    case 1: case 2: return t.rgb;
    case 3: return uPrim.rgb;
    case 4: return cor.rgb;
    case 5: return uEnv.rgb;
    case 6: return uEscala.rgb;
    case 8: case 9: return vec3(t.a);
    case 10: return vec3(uPrim.a);
    case 11: return vec3(cor.a);
    case 12: return vec3(uEnv.a);
    case 14: return vec3(uLod);
    default: return vec3(0.0);
  }
}
float escolheAlfa(int q, vec4 t, vec4 cor) {
  switch (q) {
    case 1: case 2: return t.a;
    case 3: return uPrim.a;
    case 4: return cor.a;
    case 5: return uEnv.a;
    case 6: return 1.0;
    default: return 0.0;
  }
}
void main() {
  if ((uBand & 1024u) != 0u) { sai = uPrim; return; }
  vec4 t = (uBand & 512u) != 0u ? textura() : vec4(0.0);
  vec4 c;
  vec3 b = uCor.y == 6 ? vec3(0.0) : escolheCor(uCor.y, t, vCor);
  c.rgb = (escolheCor(uCor.x, t, vCor) - b) * escolheC(uCor.z, t, vCor) + escolheCor(uCor.w, t, vCor);
  c.a = (escolheAlfa(uAlfa.x, t, vCor) - escolheAlfa(uAlfa.y, t, vCor)) * (uAlfa.z == 6 ? uLod : uAlfa.z == 0 ? 0.0 : escolheAlfa(uAlfa.z, t, vCor)) + escolheAlfa(uAlfa.w, t, vCor);
  c = clamp(c, 0.0, 1.0);
  if ((uBand & 16u) != 0u && c.a < uBlend.a) discard;
  if ((uBand & 8u) != 0u) {
    // recorte: o alfa vira a cobertura do pixel. A borda fica com um pixel de largura em qualquer resolução
    float a = clamp((c.a - 0.5) / max(fwidth(c.a), 0.0001) + 0.5, 0.0, 1.0);
    if (a < 0.5) discard;
  }
  if (uMist == 1) sai = c;
  else if (uMist == 2) sai = vec4(c.rgb, uNevoa.a);
  else if (uMist == 3) sai = vec4(mix(c.rgb, uNevoa.rgb, vCor.a), 1.0);
  else if (uMist == 4) sai = vec4(mix(c.rgb, uBlend.rgb, uNevoa.a), 1.0);
  else sai = vec4(c.rgb, 1.0);
}`;

const VS_COPIA = `#version 300 es
uniform vec4 uOnde; out vec2 vUv;
void main() { vec2 p = vec2(gl_VertexID & 1, gl_VertexID >> 1); vUv = mix(uOnde.xy, uOnde.zw, p); gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;
const FS_COPIA = `#version 300 es
precision highp float; uniform sampler2D uTex; in vec2 vUv; out vec4 sai;
void main() { sai = vec4(texture(uTex, vUv).rgb, 1.0); }`;

const TAM_VERT = 28, TAM_DES = 108;

export class Tela {
  constructor(canvas) {
    this.canvas = canvas;
    this.escala = 4;       // vezes 320x240
    this.amostras = 4;
    this.borda = false;    // mostra a borda que a TV de tubo escondia
    this.texs = new Map();
    this.telas = new Map();
    this.desenhos = 0;
    this.aoPerder = null;
    canvas.addEventListener('webglcontextlost', (e) => e.preventDefault());
    canvas.addEventListener('webglcontextrestored', () => { this.liga(); if (this.aoPerder) this.aoPerder(); });
    this.liga();
  }

  liga() {
    const gl = this.gl = this.canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance', preserveDrawingBuffer: false });
    if (!gl) throw new Error('Este navegador não tem WebGL2.');
    this.texs.clear(); this.telas.clear(); this.z = null;
    this.prog = this.programa(VS, FS);
    this.copia = this.programa(VS_COPIA, FS_COPIA);
    this.u = {};
    for (const n of ['uTex', 'uBand', 'uMist', 'uCor', 'uAlfa', 'uPrim', 'uEnv', 'uNevoa', 'uBlend', 'uEscala', 'uLod', 'uLimite', 'uMasc', 'uEspelha', 'uOrigem'])
      this.u[n] = gl.getUniformLocation(this.prog, n);
    this.uOnde = gl.getUniformLocation(this.copia, 'uOnde');
    this.vao = gl.createVertexArray();
    this.vazio = gl.createVertexArray();
    this.vbo = gl.createBuffer();
    this.vboTam = 0;
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, TAM_VERT, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, TAM_VERT, 16);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, TAM_VERT, 24);
    gl.bindVertexArray(null);
    this.maxAmostras = gl.getParameter(gl.MAX_SAMPLES);
  }

  programa(v, f) {
    const gl = this.gl, p = gl.createProgram();
    for (const [t, s] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]]) {
      const x = gl.createShader(t);
      gl.shaderSource(x, s); gl.compileShader(x);
      if (!gl.getShaderParameter(x, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error('shader: ' + gl.getShaderInfoLog(x));
      gl.attachShader(p, x);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error('programa: ' + gl.getProgramInfoLog(p));
    return p;
  }

  // Uma tela por endereço (o jogo alterna entre duas ou três); o Z é um só
  alvo(end) {
    const gl = this.gl, w = 320 * this.escala, h = 240 * this.escala, am = Math.min(this.amostras, this.maxAmostras);
    let t = this.telas.get(end);
    if (t && t.w === w && t.am === am) return t;
    if (t) { gl.deleteFramebuffer(t.fb); gl.deleteFramebuffer(t.fbTex); gl.deleteTexture(t.tex); if (t.rb) gl.deleteRenderbuffer(t.rb); }
    if (!this.z || this.zw !== w || this.zam !== am) {
      if (this.z) gl.deleteRenderbuffer(this.z);
      this.z = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, this.z);
      if (am > 1) gl.renderbufferStorageMultisample(gl.RENDERBUFFER, am, gl.DEPTH_COMPONENT24, w, h);
      else gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
      this.zw = w; this.zam = am;
      for (const x of this.telas.values()) x.w = 0;  // as outras são refeitas quando forem usadas
    }
    t = { w, h, am, suja: true };
    t.tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t.tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    t.fbTex = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbTex);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.tex, 0);
    if (am > 1) {
      t.rb = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, t.rb);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, am, gl.RGBA8, w, h);
      t.fb = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, t.rb);
    } else { t.fb = t.fbTex; t.fbTex = null; }
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.z);
    gl.disable(gl.SCISSOR_TEST);
    gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
    this.telas.set(end, t);
    return t;
  }

  // mem = memória do motor; p = endereço da Lista (web/desenho.h)
  desenha(mem, p) {
    const gl = this.gl, L = new Uint32Array(mem, p, 8);
    const [nv, nd, nt, pv, pd, pt] = L;
    if (gl.isContextLost()) return;
    gl.activeTexture(gl.TEXTURE0);
    const T = new Uint32Array(mem, pt, nt * 4);
    for (let i = 0; i < nt; i++) {
      const [vaga, w, h, o] = T.subarray(i * 4, i * 4 + 4);
      let t = this.texs.get(vaga);
      if (!t) {
        t = gl.createTexture();
        this.texs.set(vaga, t);
        gl.bindTexture(gl.TEXTURE_2D, t);
        for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      } else gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(mem, o, w * h * 4));
    }
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Uint8Array(mem, pv, nv * TAM_VERT), gl.STREAM_DRAW);
    gl.useProgram(this.prog);
    gl.enable(gl.SCISSOR_TEST);
    gl.frontFace(gl.CCW);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthFunc(gl.LEQUAL);
    gl.polygonOffset(-1, -4);
    const D = new Uint32Array(mem, pd, nd * TAM_DES / 4), I = new Int32Array(mem, pd, nd * TAM_DES / 4), F = new Float32Array(mem, pd, nd * TAM_DES / 4);
    const B = new Uint8Array(mem, pd, nd * TAM_DES), u = this.u, e = this.escala;
    const cor = (l, k) => gl.uniform4f(l, B[k] / 255, B[k + 1] / 255, B[k + 2] / 255, B[k + 3] / 255);
    let alvo = null, fim = -1, tex = -1, limpaZ = false;
    for (let i = 0; i < nd; i++) {
      const k = i * TAM_DES / 4, tipo = D[k];
      if (tipo === 1) { limpaZ = true; if (alvo) { this.limpaZ(alvo); limpaZ = false; } continue; }
      const end = D[k + 3];
      if (end !== fim) {
        alvo = this.alvo(end); fim = end; alvo.suja = true; tex = -1;
        gl.bindFramebuffer(gl.FRAMEBUFFER, alvo.fb);
        gl.viewport(0, 0, alvo.w, alvo.h);
      }
      if (limpaZ) { this.limpaZ(alvo); limpaZ = false; }
      const band = D[k + 4], mist = D[k + 5];
      gl.uniform1ui(u.uBand, band); gl.uniform1i(u.uMist, mist);
      const c = D[k + 6], a = D[k + 7];
      gl.uniform4i(u.uCor, c & 255, c >> 8 & 255, c >> 16 & 255, c >>> 24);
      gl.uniform4i(u.uAlfa, a & 255, a >> 8 & 255, a >> 16 & 255, a >>> 24);
      const b = i * TAM_DES;
      cor(u.uPrim, b + 32); cor(u.uEnv, b + 36); cor(u.uNevoa, b + 40); cor(u.uBlend, b + 44); cor(u.uEscala, b + 48);
      gl.uniform1f(u.uLod, D[k + 13] / 255);
      const x0 = Math.max(0, I[k + 14]), y0 = Math.max(0, I[k + 15]), x1 = Math.min(320, I[k + 16]), y1 = Math.min(240, I[k + 17]);
      gl.scissor(x0 * e, (240 - y1) * e, Math.max(0, x1 - x0) * e, Math.max(0, y1 - y0) * e);
      if (band & 512) {
        const v = D[k + 18];
        if (v !== tex) { gl.bindTexture(gl.TEXTURE_2D, this.texs.get(v) || null); tex = v; }
        gl.uniform2i(u.uLimite, I[k + 19], I[k + 20]);
        gl.uniform2i(u.uMasc, D[k + 21], D[k + 22]);
        gl.uniform2i(u.uEspelha, D[k + 23], D[k + 24]);
        gl.uniform2f(u.uOrigem, F[k + 25], F[k + 26]);
      }
      // o Z só é gravado com o teste ligado no WebGL
      if (band & 3) { gl.enable(gl.DEPTH_TEST); gl.depthFunc(band & 1 ? gl.LEQUAL : gl.ALWAYS); gl.depthMask((band & 2) !== 0); } else gl.disable(gl.DEPTH_TEST);
      if (band & 4) gl.enable(gl.POLYGON_OFFSET_FILL); else gl.disable(gl.POLYGON_OFFSET_FILL);
      if (mist === 1 || mist === 2) gl.enable(gl.BLEND); else gl.disable(gl.BLEND);
      if (band & 192) { gl.enable(gl.CULL_FACE); gl.cullFace((band & 192) === 192 ? gl.FRONT_AND_BACK : band & 64 ? gl.FRONT : gl.BACK); } else gl.disable(gl.CULL_FACE);
      gl.drawArrays(gl.TRIANGLES, D[k + 1], D[k + 2]);
    }
    gl.bindVertexArray(null);
    this.desenhos = nd;
  }

  limpaZ() {
    const gl = this.gl;
    gl.disable(gl.SCISSOR_TEST); gl.depthMask(true); gl.clearDepth(1); gl.clear(gl.DEPTH_BUFFER_BIT); gl.enable(gl.SCISSOR_TEST);
  }

  // Mostra a tela que o N64 está mandando para a TV
  mostra(origem) {
    const gl = this.gl;
    let t = null;
    for (const [end, x] of this.telas) if (origem >= end && origem < end + 320 * 240 * 2 && x.w) t = x;
    if (!t || gl.isContextLost()) return false;
    gl.disable(gl.SCISSOR_TEST); gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE); gl.disable(gl.POLYGON_OFFSET_FILL);
    if (t.suja && t.fbTex) {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, t.fb);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, t.fbTex);
      gl.blitFramebuffer(0, 0, t.w, t.h, 0, 0, t.w, t.h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    }
    t.suja = false;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.useProgram(this.copia);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, t.tex);
    const x = this.borda ? 0 : 9 / 320, y = this.borda ? 0 : 7 / 240;
    gl.uniform4f(this.uOnde, x, y, 1 - x, 1 - y);
    gl.bindVertexArray(this.vazio);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
    return true;
  }
}
