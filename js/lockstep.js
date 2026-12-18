// Lockstep com atraso de entrada: todo mundo roda o mesmo quadro com a mesma
// entrada de todos. A entrada de cada jogador vale D quadros depois de ser
// lida (D = atraso dele), e o quadro f só roda quando já chegou a entrada de
// todas as portas para f. Como o emulador é determinístico, os jogos ficam
// iguais sem mandar vídeo nem estado: só ~20 bytes por quadro por jogador.

export const QUADRO_MS = 1000 / (60 / 1.001); // VI do N64 NTSC
const ANEL = 4096;      // quadros guardados por porta
const W = 9;            // por quadro: botões (bits 0-15) + 8 meias-direções analógicas
const MAX_BLOCO = 60;   // quadros por porta num pacote
const TOLERANCIA = QUADRO_MS * 0.25;

export class Lockstep {
  // portas: portas em jogo (ex. [0, 1]); minha: a deste PC; atraso: D inicial.
  constructor({ portas, minha, atraso, aplica }) {
    this.portas = portas.slice();
    this.minha = minha;
    this.atraso = Math.max(0, atraso | 0);
    this.aplica = aplica;              // (porta, indice, valor) -> núcleo
    this.quadro = 0;                   // próximo quadro a rodar
    this.ativo = false;
    this.alvo = 0;
    this.buf = []; this.tem = []; this.contig = []; this.aplicado = []; this.fim = [];
    for (let p = 0; p < 4; p++) {
      this.buf[p] = new Uint16Array(ANEL * W);
      this.tem[p] = new Int32Array(ANEL).fill(-1);
      this.contig[p] = -1;
      this.aplicado[p] = new Int32Array(W).fill(0);
      this.fim[p] = Infinity;          // quadro a partir do qual a porta saiu
    }
    this.local = new Uint16Array(W);
    this.extras = new Map();           // porta -> entrada mais recente (quem só vê a tela deste PC)
    this.links = [];                   // { porta, envia(ArrayBuffer), ack: Int32Array(4), ultimoEnvio }
    this.esperandoDesde = 0;
    this.esperandoPorta = -1;
    this.esperaTotal = 0;
    for (let f = 0; f < this.atraso; f++) this.poe(this.minha, f, this.local);
  }

  // ---------- entrada local ----------
  entrada(indice, valor) {
    if (indice < 16) {
      if (valor) this.local[0] |= (1 << indice); else this.local[0] &= ~(1 << indice);
    } else this.local[1 + indice - 16] = valor;
  }

  // Porta de quem não roda o jogo (vê a tela do anfitrião): a entrada chega
  // pela rede e este PC a põe na linha do tempo como se fosse local, com o
  // mesmo atraso do anfitrião. Chamar antes do primeiro quadro.
  adicionaLocal(p) {
    this.extras.set(p, new Uint16Array(W));
    for (let f = 0; f < this.atraso; f++) this.poe(p, f, this.extras.get(p));
  }
  entradaExtra(p, vals) { const e = this.extras.get(p); if (e) e.set(vals.subarray(0, W)); }

  // ---------- tabela de entradas ----------
  poe(p, f, vals, off = 0) {
    if (f <= this.contig[p] || f < this.quadro - ANEL / 2 || f > this.quadro + ANEL / 2) return;
    const i = f % ANEL;
    this.buf[p].set(vals.subarray(off, off + W), i * W);
    this.tem[p][i] = f;
    while (this.tem[p][(this.contig[p] + 1) % ANEL] === this.contig[p] + 1) this.contig[p]++;
  }
  temQuadro(p, f) { return f >= this.fim[p] || this.contig[p] >= f; }

  // Porta saiu (decidido pelo anfitrião): do quadro `desde` em diante ela
  // conta como controle solto.
  encerraPorta(p, desde) { this.fim[p] = Math.min(this.fim[p], desde); }

  // ---------- laço: chamado antes de cada quadro (preMainLoop) ----------
  passo(agora) {
    if (!this.ativo) return false;
    const f = this.quadro;
    if (agora < this.alvo - TOLERANCIA) return false;
    for (const p of this.portas) {
      if (p === this.minha || this.extras.has(p)) continue;
      if (!this.temQuadro(p, f)) {
        if (this.esperandoPorta < 0) { this.esperandoPorta = p; this.esperandoDesde = agora; }
        this.enviaSeParado(agora);
        return false;
      }
    }
    if (this.esperandoPorta >= 0) {
      this.esperaTotal += agora - this.esperandoDesde;
      this.esperandoPorta = -1;
    }
    // A minha entrada para f + D é lida agora (a de f já foi lida antes).
    while (this.contig[this.minha] < f + this.atraso) this.poe(this.minha, this.contig[this.minha] + 1, this.local);
    for (const [p, e] of this.extras) while (this.contig[p] < f + this.atraso) this.poe(p, this.contig[p] + 1, e);
    this.enviaTodos(agora);
    // Aplica no núcleo a entrada de todo mundo para o quadro f.
    for (const p of this.portas) {
      const saiu = f >= this.fim[p];
      const base = (f % ANEL) * W;
      const ap = this.aplicado[p];
      for (let k = 0; k < W; k++) {
        const v = saiu ? 0 : this.buf[p][base + k];
        if (v === ap[k]) continue;
        if (k === 0) {
          const mud = v ^ ap[0];
          for (let b = 0; b < 16; b++) if (mud & (1 << b)) this.aplica(p, b, (v >> b) & 1);
        } else this.aplica(p, 16 + k - 1, v);
        ap[k] = v;
      }
    }
    this.alvo += QUADRO_MS;
    if (this.alvo < agora - QUADRO_MS) this.alvo = agora; // atrasou: não corre atrás
    return true;
  }
  depois() { this.quadro++; }

  comeca(agora) { this.ativo = true; this.alvo = agora; }

  // ---------- rede ----------
  adicionaLink(link) {
    link.ack = new Int32Array(4).fill(-1);
    link.ultimoEnvio = 0;
    this.links.push(link);
  }
  removeLink(link) { this.links = this.links.filter((l) => l !== link); }

  enviaSeParado(agora) {
    for (const l of this.links) if (agora - l.ultimoEnvio > 30) this.enviaPara(l, agora);
  }
  enviaTodos(agora) { for (const l of this.links) this.enviaPara(l, agora); }

  // Pacote: [1][nb] [quadro u32] [contig 4×i32] e blocos [porta][início u32][qtd u16][qtd×W u16].
  // Cada lado manda ao outro o que ele ainda não confirmou (ack), menos a
  // porta do próprio destinatário.
  enviaPara(l, agora) {
    const blocos = [];
    let tam = 2 + 4 + 16;
    for (const p of this.portas) {
      if (p === l.porta) continue;
      const de = Math.max(l.ack[p] + 1, this.quadro - ANEL / 2 + 1, 0);
      const ate = Math.min(this.contig[p], de + MAX_BLOCO - 1);
      if (ate < de) continue;
      blocos.push([p, de, ate - de + 1]);
      tam += 7 + (ate - de + 1) * W * 2;
    }
    const ab = new ArrayBuffer(tam);
    const dv = new DataView(ab);
    dv.setUint8(0, 1); dv.setUint8(1, blocos.length);
    dv.setUint32(2, this.quadro);
    for (let p = 0; p < 4; p++) dv.setInt32(6 + p * 4, this.contig[p]);
    let o = 22;
    for (const [p, de, n] of blocos) {
      dv.setUint8(o, p); dv.setUint32(o + 1, de); dv.setUint16(o + 5, n); o += 7;
      for (let f = de; f < de + n; f++) {
        const base = (f % ANEL) * W;
        for (let k = 0; k < W; k++) { dv.setUint16(o, this.buf[p][base + k]); o += 2; }
      }
    }
    try { l.envia(ab); } catch (e) { /* canal fechando */ }
    l.ultimoEnvio = agora;
  }

  recebe(l, ab) {
    const dv = new DataView(ab);
    if (dv.getUint8(0) !== 1) return;
    const nb = dv.getUint8(1);
    l.quadroRemoto = dv.getUint32(2);
    for (let p = 0; p < 4; p++) l.ack[p] = Math.max(l.ack[p], dv.getInt32(6 + p * 4));
    let o = 22;
    const vals = new Uint16Array(W);
    for (let b = 0; b < nb; b++) {
      const p = dv.getUint8(o), de = dv.getUint32(o + 1), n = dv.getUint16(o + 5); o += 7;
      for (let f = de; f < de + n; f++) {
        for (let k = 0; k < W; k++) { vals[k] = dv.getUint16(o); o += 2; }
        if (p !== this.minha && !this.extras.has(p)) this.poe(p, f, vals);
      }
    }
  }
}
