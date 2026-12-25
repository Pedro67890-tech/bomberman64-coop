// controles.js - junta toque na tela, teclado e controles ligados ao aparelho num estado por jogador, no formato do motor:
// botões do N64 << 16 | x << 8 | y (o analógico vai de -82 a 82).
export const B = { A: 0x8000, B: 0x4000, Z: 0x2000, START: 0x1000, CIMA: 0x0800, BAIXO: 0x0400, ESQ: 0x0200, DIR: 0x0100, L: 0x0020, R: 0x0010, CC: 0x0008, CB: 0x0004, CE: 0x0002, CD: 0x0001 };
const VARA = 82;
const TECLAS = {
  KeyX: B.A, KeyC: B.B, KeyZ: B.Z, Enter: B.START, KeyA: B.L, KeyS: B.R, KeyI: B.CC, KeyK: B.CB, KeyJ: B.CE, KeyL: B.CD, KeyT: B.CIMA, KeyG: B.BAIXO, KeyF: B.ESQ, KeyH: B.DIR,
};
const VARA_TECLAS = { ArrowUp: [0, 1], ArrowDown: [0, -1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
// controle no arranjo padrão do navegador (Xbox, PlayStation, Switch, 8BitDo): igual ao app do PC
const BOTOES = { 0: B.A, 1: B.B, 2: B.B, 3: B.CC, 4: B.L, 5: B.R, 6: B.Z, 7: B.Z, 9: B.START, 12: B.CIMA, 13: B.BAIXO, 14: B.ESQ, 15: B.DIR };

function poeVara(e, x, y) {
  const t = Math.hypot(x, y);
  if (t > 1) { x /= t; y /= t; }
  const a = Math.round(x * VARA), b = Math.round(y * VARA);
  if (a * a + b * b > e.x * e.x + e.y * e.y) { e.x = a; e.y = b; }
}

export class Controles {
  constructor() {
    this.jogadores = 1;
    this.solto = false;            // menu aberto: o jogo não recebe nada
    this.soltando = false;
    this.teclas = new Set();
    this.toque = { botoes: 0, x: 0, y: 0 };
    this.usou = '';                // último jeito usado: 'toque', 'controle' ou 'teclado'
    this.aoMenu = null;
    this.menuApertado = false;
    this.saida = new Uint32Array(4);
    addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement) return;
      if (e.code === 'Escape') { if (!e.repeat && this.aoMenu) this.aoMenu(); e.preventDefault(); return; }
      if (this.solto || !(e.code in TECLAS || e.code in VARA_TECLAS)) return;
      e.preventDefault();
      this.usou = 'teclado';
      this.teclas.add(e.code);
    });
    addEventListener('keyup', (e) => this.teclas.delete(e.code));
    addEventListener('blur', () => this.teclas.clear());
  }
  solta(s) { if (this.solto && !s) this.soltando = true; this.solto = s; if (s) { this.teclas.clear(); this.toque = { botoes: 0, x: 0, y: 0 }; } }  // o A que fechou o menu não vale no jogo
  aparelhos() { return navigator.getGamepads ? [...navigator.getGamepads()].filter((g) => g && g.connected && g.buttons.length >= 4) : []; }
  le() {
    const r = [0, 1, 2, 3].map(() => ({ b: 0, x: 0, y: 0 }));
    r[0].b |= this.toque.botoes;
    if (this.toque.x || this.toque.y) poeVara(r[0], this.toque.x, this.toque.y);
    let x = 0, y = 0;
    for (const t of this.teclas) { r[0].b |= TECLAS[t] || 0; const v = VARA_TECLAS[t]; if (v) { x += v[0]; y += v[1]; } }
    if (x || y) poeVara(r[0], x, y);
    let menu = false;
    this.aparelhos().forEach((g, k) => {
      const j = this.jogadores === 1 ? 0 : k;  // com um jogador só, qualquer controle serve; com mais, um para cada
      if (j >= this.jogadores) return;
      let b = 0;
      g.buttons.forEach((x, i) => { if (x.pressed || x.value > 0.45) { b |= BOTOES[i] || 0; if (i === 8) menu = true; } });
      const [ex = 0, ey = 0, dx = 0, dy = 0] = g.axes;
      if (dy < -0.45) b |= B.CC; if (dy > 0.45) b |= B.CB; if (dx < -0.45) b |= B.CE; if (dx > 0.45) b |= B.CD;
      const m = Math.hypot(ex, ey), z = 0.12;
      if (m > z) { const e = Math.min((m - z) / (0.95 - z), 1) / m; poeVara(r[j], ex * e, -ey * e); }
      if (b || m > 0.4) this.usou = 'controle';
      r[j].b |= b;
    });
    if (menu && !this.menuApertado && this.aoMenu) this.aoMenu();
    this.menuApertado = menu;
    if (this.soltando && !this.solto && !r.some((e) => e.b)) this.soltando = false;
    const mudo = this.solto || this.soltando;
    r.forEach((e, i) => { this.saida[i] = mudo ? 0 : (e.b << 16 | (e.x & 255) << 8 | (e.y & 255)) >>> 0; });
    return this.saida;
  }
}

// ---------------------------------------------------------------- botões na tela
// medidas em centésimos do lado menor da tela, a partir do canto indicado
const LUGARES = [
  { id: 'A', b: B.A, x: -15, y: -25, r: 10.5, canto: 'dir', cor: '#3f7bff' },
  { id: 'B', b: B.B, x: -36, y: -17, r: 8.5, canto: 'dir', cor: '#2fb866' },
  { id: 'Z', b: B.Z, x: -11, y: -48, r: 7, canto: 'dir', cor: '#8b90ad' },
  { id: 'C◀', b: B.CE, x: -47, y: -38, r: 5, canto: 'dir', cor: '#f1b91c' },
  { id: 'C▶', b: B.CD, x: -29, y: -38, r: 5, canto: 'dir', cor: '#f1b91c' },
  { id: 'C▲', b: B.CC, x: -38, y: -47, r: 5, canto: 'dir', cor: '#f1b91c' },
  { id: 'C▼', b: B.CB, x: -38, y: -32, r: 5, canto: 'dir', cor: '#f1b91c' },
  { id: 'R', b: B.R, x: -8, y: -63, r: 5.5, canto: 'dir', cor: '#8b90ad' },
  { id: 'L', b: B.L, x: 8, y: -63, r: 5.5, canto: 'esq', cor: '#8b90ad' },
  { id: 'START', b: B.START, x: 0, y: -7, r: 5, canto: 'meio', cor: '#e8505f' },
];
const RAIO_VARA = 13;

export class Toque {
  constructor(el, controles) {
    this.el = el; this.c = controles; this.dedos = new Map(); this.tamanho = 1; this.forca = 0.55;
    this.itens = LUGARES.map((l) => {
      const d = document.createElement('div');
      d.className = 'bt' + (l.r < 6 ? ' peq' : ''); d.textContent = l.id; d.style.setProperty('--cor', l.cor);
      el.append(d);
      return { ...l, d };
    });
    this.base = document.createElement('div'); this.base.className = 'vara';
    this.pino = document.createElement('div'); this.pino.className = 'pino';
    this.base.append(this.pino); el.append(this.base);
    // eventos de toque mesmo: no Safari são os que menos atrasam e acompanham o dedo fora do elemento
    for (const n of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) el.addEventListener(n, (e) => { e.preventDefault(); this.ouve(e); }, { passive: false });
    addEventListener('resize', () => this.arruma());
    this.arruma();
  }
  arruma() {
    const L = this.el.clientWidth || innerWidth, A = this.el.clientHeight || innerHeight;
    this.u = Math.min(L, A, 900) / 100 * this.tamanho;
    this.larg = L; this.alt = A;
    for (const i of this.itens) {
      i.px = (i.canto === 'dir' ? L : i.canto === 'esq' ? 0 : L / 2) + i.x * this.u; i.py = A + i.y * this.u; i.pr = i.r * this.u;
      Object.assign(i.d.style, { left: i.px - i.pr + 'px', top: i.py - i.pr + 'px', width: i.pr * 2 + 'px', height: i.pr * 2 + 'px', fontSize: (i.id.length > 2 ? i.pr * 0.5 : i.pr * 0.75) + 'px' });
    }
    this.casa = { x: 22 * this.u, y: A - 26 * this.u };
    this.el.style.setProperty('--forca', this.forca);
    this.desenhaVara(null);
  }
  desenhaVara(d) {
    const r = RAIO_VARA * this.u, c = d || { cx: this.casa.x, cy: this.casa.y, x: 0, y: 0 };
    Object.assign(this.base.style, { left: c.cx - r + 'px', top: c.cy - r + 'px', width: r * 2 + 'px', height: r * 2 + 'px' });
    this.pino.style.transform = `translate(${c.x * r * 0.75}px, ${-c.y * r * 0.75}px)`;
    this.base.classList.toggle('viva', !!d);
  }
  // o botão mais perto do dedo, com uma folga em volta
  perto(x, y) {
    let m = null, md = 1e9;
    for (const i of this.itens) { const d = Math.hypot(x - i.px, y - i.py) / (i.pr + 2.2 * this.u); if (d < 1 && d < md) { md = d; m = i; } }
    return m;
  }
  ouve(e) {
    const q = this.el.getBoundingClientRect();
    if (e.type === 'touchstart') {
      this.c.usou = 'toque';
      for (const t of e.changedTouches) {
        const x = t.clientX - q.left, y = t.clientY - q.top, i = this.perto(x, y);
        if (!i && x < this.larg * 0.5 && ![...this.dedos.values()].some((d) => d.vara)) {
          // a vara nasce onde o dedo encosta
          const r = RAIO_VARA * this.u;
          this.dedos.set(t.identifier, { vara: true, cx: Math.max(r, Math.min(x, this.larg * 0.5 - r)), cy: Math.max(r, Math.min(y, this.alt - r)), x: 0, y: 0 });
        } else this.dedos.set(t.identifier, { i });
      }
    }
    if (e.type === 'touchend' || e.type === 'touchcancel') for (const t of e.changedTouches) this.dedos.delete(t.identifier);
    else for (const t of e.changedTouches) {
      const d = this.dedos.get(t.identifier), x = t.clientX - q.left, y = t.clientY - q.top;
      if (!d) continue;
      if (d.vara) {
        const r = RAIO_VARA * this.u;
        let vx = (x - d.cx) / r, vy = -(y - d.cy) / r;
        const m = Math.hypot(vx, vy);
        if (m > 1.35) { d.cx += (vx - vx / m * 1.35) * r; d.cy -= (vy - vy / m * 1.35) * r; }  // o dedo foi longe: a base vai atrás
        if (m > 1) { vx /= m; vy /= m; }
        const z = 0.14, k = m > z ? Math.min((m - z) / (0.9 - z), 1) / Math.min(m, 1) : 0;
        d.x = vx * k; d.y = vy * k;
      } else d.i = this.perto(x, y);  // escorregar de um botão para outro também vale
    }
    // dedos que o sistema esqueceu de avisar que saíram
    const vivos = new Set([...e.touches].map((t) => t.identifier));
    for (const k of this.dedos.keys()) if (!vivos.has(k)) this.dedos.delete(k);
    this.junta();
  }
  junta() {
    let b = 0, v = null;
    const ativos = new Set();
    for (const d of this.dedos.values()) { if (d.vara) v = d; else if (d.i) { b |= d.i.b; ativos.add(d.i); } }
    for (const i of this.itens) i.d.classList.toggle('ap', ativos.has(i));
    this.desenhaVara(v);
    if (!this.c.solto) this.c.toque = { botoes: b, x: v ? v.x : 0, y: v ? v.y : 0 };
  }
  larga() { this.dedos.clear(); this.junta(); }
}
