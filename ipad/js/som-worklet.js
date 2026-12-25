// som-worklet.js - toca as amostras do jogo na velocidade da placa de som (o mesmo filtro de app/som.cpp)
const ANEL = 1 << 15, LADO = 8, FASES = 256, ALVO = 0.055;
const filtro = new Float32Array((FASES + 1) * LADO * 2);
for (let f = 0; f <= FASES; f++) {
  let soma = 0;
  const v = [];
  for (let i = 0; i < LADO * 2; i++) {
    const x = i - (LADO - 1) - f / FASES;
    const s = Math.abs(x) < 1e-9 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
    v[i] = Math.abs(x) < LADO ? s * (0.5 + 0.5 * Math.cos(Math.PI * x / LADO)) : 0;
    soma += v[i];
  }
  for (let i = 0; i < LADO * 2; i++) filtro[f * LADO * 2 + i] = v[i] / soma;
}
class Som extends AudioWorkletProcessor {
  constructor() {
    super();
    this.e = new Float32Array(ANEL); this.d = new Float32Array(ANEL);
    this.escrito = 0; this.lido = 0; this.hz = 32006; this.tocando = false; this.ganho = 0; this.volume = 0.8; this.faltou = 0; this.pulou = 0; this.blocos = 0;
    this.port.onmessage = (ev) => {
      const m = ev.data;
      if (m.volume !== undefined) { this.volume = m.volume; return; }
      if (this.escrito - this.lido > ANEL * 0.8) return;
      this.hz = m.hz;
      const a = m.som;
      for (let i = 0; i < a.length; i += 2) { const k = this.escrito++ & (ANEL - 1); this.e[k] = a[i]; this.d[k] = a[i + 1]; }
    };
  }
  process(_, saidas) {
    const s = saidas[0], E = s[0], D = s[1] || s[0], n = E.length, alvo = ALVO * this.hz;
    let tem = this.escrito - this.lido - LADO;
    if (!this.tocando && tem >= alvo) this.tocando = true;
    if (tem > alvo * 4) { this.lido += tem - alvo; tem = alvo; this.ganho = 0; this.pulou++; }  // acumulou demais: pula
    const passo = this.hz / sampleRate * (1 + Math.max(-0.005, Math.min(0.005, (tem - alvo) / alvo * 0.005)));
    const vv = this.volume * this.volume;
    for (let i = 0; i < n; i++) {
      let a = 0, b = 0;
      const resta = this.escrito - this.lido;
      if (this.tocando && resta < LADO + 2) { this.tocando = false; this.faltou++; }
      this.ganho += ((this.tocando ? 1 : 0) - this.ganho) * 0.01;
      const p = Math.floor(this.lido);
      if (p >= LADO && resta >= LADO + 1) {
        const fr = (this.lido - p) * FASES, f = Math.floor(fr), k = fr - f, o = f * LADO * 2;
        for (let j = 0; j < LADO * 2; j++) {
          const c = filtro[o + j] + (filtro[o + LADO * 2 + j] - filtro[o + j]) * k, q = (p - (LADO - 1) + j) & (ANEL - 1);
          a += this.e[q] * c; b += this.d[q] * c;
        }
      }
      if (this.tocando || (resta >= LADO + 2 && this.ganho > 0.01)) this.lido += passo;
      const g = vv * this.ganho;
      E[i] = Math.max(-1, Math.min(1, a * g)); D[i] = Math.max(-1, Math.min(1, b * g));
    }
    if (++this.blocos % 128 === 0) this.port.postMessage({ ms: (this.escrito - this.lido) / this.hz * 1000, faltou: this.faltou, pulou: this.pulou });
    return true;
  }
}
registerProcessor('som-do-jogo', Som);
