// som.js - liga a saída de som. No iPad ela só pode começar depois de um toque na tela.
export class Som {
  constructor() { this.volume = 0.8; this.estado = { ms: 0, faltou: 0, pulou: 0 }; }
  // chamar dentro de um toque ou clique; pode repetir à vontade
  async acorda() {
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* versão antiga */ }  // toca mesmo com o iPad no silencioso
    // o Safari às vezes volta do segundo plano com o som dizendo que toca, mas parado: aí começa outro
    if (this.ctx && this.ctx.state === 'running') {
      const t = this.ctx.currentTime, q = performance.now();
      if (!this.relogio || this.relogio.t !== t) this.relogio = { t, q };
      else if (q - this.relogio.q > 1000) { this.ctx.close().catch(() => {}); this.ctx = this.no = this.relogio = null; }
    }
    if (!this.ctx) {
      const C = window.AudioContext || window.webkitAudioContext;
      if (!C) return;
      this.ctx = new C({ latencyHint: 'interactive' });
      this.pronto = this.monta().catch((e) => console.warn('som: ' + e.message));
    }
    if (this.ctx.state !== 'running') try { await this.ctx.resume(); } catch { /* tenta no próximo toque */ }
  }
  async monta() {
    await this.ctx.audioWorklet.addModule(new URL('./som-worklet.js', import.meta.url));
    this.no = new AudioWorkletNode(this.ctx, 'som-do-jogo', { numberOfInputs: 0, outputChannelCount: [2] });
    this.no.port.onmessage = (ev) => { this.estado = ev.data; };
    this.no.connect(this.ctx.destination);
    this.no.port.postMessage({ volume: this.volume });
  }
  poeVolume(v) { this.volume = v; if (this.no) this.no.port.postMessage({ volume: v }); }
  poe(amostras, hz) { if (this.no && this.ctx.state === 'running') this.no.port.postMessage({ som: amostras, hz }, [amostras.buffer]); }
}
