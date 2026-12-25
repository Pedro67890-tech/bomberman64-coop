// motor.js - carrega o jogo (WebAssembly) e faz ele andar: 60 vezes por segundo, igual ao PC.
import { wasi } from './wasi.js';
import { Avisos, Canais } from './rede.js';

const dec = new TextDecoder(), enc = new TextEncoder();

export class Motor {
  constructor(tela, som) {
    this.tela = tela; this.som = som;
    this.pausado = false; this.parado = true; this.aoCair = null; this.aoSalvar = null;
    this.medidas = { tiques: 0, desenhos: 0, ms: 0, pior: 0, dobro: 0, vazio: 0 };
    this.botoes = () => null;  // devolve Uint32Array(4)
  }

  // modulo: WebAssembly.Module; rom: 16 MB já com o mod, na ordem de bytes do cartucho (.z64)
  async liga(modulo, rom, salvo, jogadores) {
    this.avisos = new Avisos((d) => { this.poe(d); this.w.web_aviso(d.length); });
    this.canais = new Canais((lo, hi, d) => {
      if (d.length > 2048 || this.parado) return;
      this.poe(d);
      this.tenta(() => this.w.web_pacote(lo, hi, d.length));
    });
    let mem = null;
    const txt = (p, n) => dec.decode(new Uint8Array(mem.buffer, p, n));
    const bm = {
      diz: (p, n) => console.log(txt(p, n)),
      desenha: (l) => { if (!this.escondido) { this.tela.desenha(mem.buffer, l); this.novo = true; this.medidas.desenhos++; } },
      avisos_liga: (p, n) => this.avisos.liga(txt(p, n)),
      avisos_desliga: () => this.avisos.desliga(),
      avisos_publica: (p, n) => this.avisos.publica(new Uint8Array(mem.buffer, p, n)),
      avisos_ligados: () => this.avisos.ligados(),
      rtc_abre: (lo, hi, o) => this.canais.abre(lo >>> 0, hi >>> 0, !!o),
      rtc_fecha: (lo, hi) => this.canais.fecha(lo >>> 0, hi >>> 0),
      rtc_estado: (lo, hi) => this.canais.estado(lo >>> 0, hi >>> 0),
      rtc_descricao: (lo, hi, p, cabe) => {
        const b = enc.encode(this.canais.descricao(lo >>> 0, hi >>> 0));
        if (b.length > cabe) return 0;
        new Uint8Array(mem.buffer, p, b.length).set(b);
        return b.length;
      },
      rtc_do_outro: (lo, hi, p, n) => this.canais.doOutro(lo >>> 0, hi >>> 0, txt(p, n)),
      rtc_envia: (lo, hi, p, n) => this.canais.envia(lo >>> 0, hi >>> 0, new Uint8Array(mem.buffer, p, n).slice()),
    };
    const inst = await WebAssembly.instantiate(modulo, { wasi_snapshot_preview1: wasi(() => mem), bm });
    const w = this.w = inst.exports;
    mem = this.mem = w.memory;
    w._initialize();
    this.pBotoes = w.web_mem(16); this.pp = w.web_mem(8);
    const r = w.web_mem(rom.length);
    new Uint8Array(mem.buffer, r, rom.length).set(rom);
    const d = new DataView(mem.buffer, r, rom.length);
    for (let i = 0; i < rom.length; i += 4) d.setUint32(i, d.getUint32(i, false), true);  // na ordem da memória do jogo
    let s = 0;
    if (salvo && salvo.length === 512) { s = w.web_mem(512); new Uint8Array(mem.buffer, s, 512).set(salvo); }
    this.jogadores = jogadores;
    w.web_liga(r, s, jogadores);
    this.versao = (w.web_versao() >>> 0).toString(16).toUpperCase().padStart(8, '0');
  }
  poe(d) { new Uint8Array(this.mem.buffer, this.w.web_area(), d.length).set(d); }

  // Um erro aqui dentro acaba com o jogo: guarda o que dá e avisa a tela
  tenta(f) {
    try { return f(); } catch (e) {
      if (!this.parado) { this.parado = true; console.error('o motor parou: ' + e.message + '\n' + e.stack); try { this.avisos.desliga(); } catch { /* */ } if (this.aoCair) this.aoCair(e); }
      return null;
    }
  }

  comeca() {
    this.parado = false;
    this.prox = performance.now();
    this.antes = this.prox;
    const quadro = () => { requestAnimationFrame(quadro); if (!document.hidden) this.volta(performance.now()); };
    requestAnimationFrame(quadro);
    // Página escondida (outra aba): o navegador para de desenhar, mas a partida dos amigos não pode parar junto
    const rel = new Worker(URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 16)'], { type: 'text/javascript' })));
    rel.onmessage = () => { if (document.hidden && this.naSala && !this.cochilando) this.volta(performance.now()); };
  }

  volta(agora) {
    if (this.parado) return;
    this.escondido = document.hidden;
    if (this.pausado && !this.naSala) { this.prox = agora; if (this.redesenha) this.mostra(); return; }
    const passo = 1000 / 60 * this.w.web_ritmo();
    let atras = (agora - this.prox) / passo;
    if (atras > 6 || atras < -6) { this.prox = agora; atras = 0; }  // engasgou: segue daqui (o online alcança os outros sozinho)
    // Perto da hora certa vale um tique por imagem: sem isto, uma diferença mínima entre os relógios dá um tranco de vez em quando
    let n = atras > 0.6 ? Math.min(4, Math.ceil(atras - 0.6) + 1) : atras < -0.6 ? 0 : 1;
    if (n > 1) this.medidas.dobro++; else if (!n) this.medidas.vazio++;
    const t0 = performance.now();
    while (n--) {
      this.prox += passo;
      const b = this.botoes();
      new Uint32Array(this.mem.buffer, this.pBotoes, 4).set(b);
      if (this.tenta(() => this.w.web_tique(this.pBotoes)) === null) return;
      this.medidas.tiques++;
      this.manda_som();
    }
    if (this.novo || this.redesenha) this.mostra();
    const ms = performance.now() - t0;
    this.medidas.ms += (ms - this.medidas.ms) * 0.05;
    if (ms > this.medidas.pior) this.medidas.pior = ms;
    if (++this.conta % 60 === 0) this.guarda(false);
  }
  mostra() { this.novo = this.redesenha = false; this.tela.mostra(this.w.web_origem()); }
  manda_som() {
    const n = this.w.web_som(this.pp);
    if (!n || this.escondido) return;
    const p = new Uint32Array(this.mem.buffer, this.pp, 1)[0];
    this.som.poe(new Float32Array(this.mem.buffer, p, n * 2).slice(), this.w.web_som_hz());
  }
  // o cartucho, se mudou
  guarda(agora) {
    if (!this.w) return;
    const p = this.tenta(() => this.w.web_salvo(agora ? 1 : 0));
    if (p && this.aoSalvar) this.aoSalvar(new Uint8Array(this.mem.buffer, p, 512).slice());
  }
  reinicia() { if (!this.naSala) this.tenta(() => this.w.web_reinicia()); }
  poeJogadores(n) { this.jogadores = n; this.w.web_jogadores(n); }

  // ---- sala
  codigoNovo() { const n = this.w.web_sala_nova(); return dec.decode(new Uint8Array(this.mem.buffer, this.w.web_area(), n)); }
  entra(codigo, nome, pessoa, cria) {
    const b = enc.encode(codigo + nome);
    this.poe(b);
    this.naSala = true;
    this.tenta(() => this.w.web_entra(cria ? 1 : 0, b.length - 6, pessoa[0], pessoa[1]));
  }
  // Aparelho que congela a página quando a tela apaga (iPad, celular): despede-se antes; ao acender, volta para a sala sozinho
  cochila() { this.cochilando = !!(this.naSala && this.tenta(() => this.w.web_cochila())); }
  acorda() { this.cochilando = false; this.redesenha = true; }
  sai() { this.naSala = false; this.tenta(() => this.w.web_sai()); }
  tira(no) { this.tenta(() => this.w.web_tira(no)); }
  situacao() {
    const n = this.w.web_situacao(this.pp);
    const s = JSON.parse(dec.decode(new Uint8Array(this.mem.buffer, new Uint32Array(this.mem.buffer, this.pp, 1)[0], n)));
    this.naSala = s.fase !== 0;
    return s;
  }
}
Motor.prototype.conta = 0;
