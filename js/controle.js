// Teclado e controle de quem só vê a tela do anfitrião (sem emulador neste
// PC). Mesmo formato do lockstep: palavra 0 = botões (índices 0-15 do
// EmulatorJS), palavras 1-8 = meias-direções analógicas 16-23 (0..0x7fff).

// Mesmas teclas padrão do site (por posição da tecla, vale em qualquer layout).
const TECLAS = {
  KeyX: 0, KeyZ: 1, Enter: 3, NumpadEnter: 3,
  KeyT: 4, KeyG: 5, KeyF: 6, KeyH: 7,
  KeyQ: 10, KeyW: 11, KeyA: 12,
  ArrowRight: 16, ArrowLeft: 17, ArrowDown: 18, ArrowUp: 19,
  KeyL: 20, KeyJ: 21, KeyK: 22, KeyI: 23,
};
// Controle no mapeamento padrão do navegador (Xbox/PS/8BitDo):
// A/✕ = A, X/□ = B, Start, direcional, LB/L1 = L, RB/R1 = R, LT/L2 e RT/R2 = Z.
const BOTOES = { 0: 0, 2: 1, 9: 3, 12: 4, 13: 5, 14: 6, 15: 7, 4: 10, 5: 11, 6: 12, 7: 12 };
const ZONA_MORTA = 0.15;

export class Controle {
  constructor(aoMudar) {
    this.aoMudar = aoMudar;
    this.teclas = new Uint16Array(9);
    this.estado = new Uint16Array(9);
    this.ativo = true;
    const tecla = (ev, desce) => {
      if (!this.ativo) return;
      const i = TECLAS[ev.code];
      if (i === undefined) return;
      ev.preventDefault();
      if (i < 16) {
        if (desce) this.teclas[0] |= 1 << i; else this.teclas[0] &= ~(1 << i);
      } else this.teclas[1 + i - 16] = desce ? 0x7fff : 0;
      this.atualiza();
    };
    window.addEventListener('keydown', (ev) => { if (!ev.repeat) tecla(ev, true); });
    window.addEventListener('keyup', (ev) => tecla(ev, false));
    window.addEventListener('blur', () => { this.teclas.fill(0); this.atualiza(); });
    this.tempo = setInterval(() => this.atualiza(), 8);
  }
  atualiza() {
    const novo = this.teclas.slice();
    const gps = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const gp of gps) {
      if (!gp || !gp.connected) continue;
      gp.buttons.forEach((b, i) => {
        const n = BOTOES[i];
        if (n !== undefined && (b.pressed || b.value > 0.5)) novo[0] |= 1 << n;
      });
      const eixo = (v, mais, menos) => {
        if (Math.abs(v) < ZONA_MORTA) return;
        const q = Math.min(0x7fff, Math.round(Math.abs(v) * 0x7fff));
        const k = 1 + (v > 0 ? mais : menos) - 16;
        novo[k] = Math.max(novo[k], q);
      };
      if (gp.axes.length >= 2) { eixo(gp.axes[0], 16, 17); eixo(gp.axes[1], 18, 19); }
      if (gp.axes.length >= 4) { eixo(gp.axes[2], 20, 21); eixo(gp.axes[3], 22, 23); }
    }
    let mudou = false;
    for (let k = 0; k < 9; k++) if (novo[k] !== this.estado[k]) { mudou = true; break; }
    if (mudou) { this.estado = novo; this.aoMudar(this.estado); }
  }
  para() { this.ativo = false; clearInterval(this.tempo); }
}

// Pacote da entrada de quem vê a tela: [3][0][seq u32][9 × u16].
export function pacoteEntrada(seq, estado) {
  const ab = new ArrayBuffer(6 + 18), dv = new DataView(ab);
  dv.setUint8(0, 3); dv.setUint32(2, seq);
  for (let k = 0; k < 9; k++) dv.setUint16(6 + k * 2, estado[k]);
  return ab;
}
export function lePacoteEntrada(ab) {
  const dv = new DataView(ab);
  const v = new Uint16Array(9);
  for (let k = 0; k < 9; k++) v[k] = dv.getUint16(6 + k * 2);
  return { seq: dv.getUint32(2), v };
}
