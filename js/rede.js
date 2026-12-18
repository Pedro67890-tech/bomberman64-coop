// Conexão entre os navegadores.
// 1) Sinalização: para abrir a conexão direta, os navegadores precisam trocar
//    umas linhas de texto (ofertas WebRTC). Elas passam por servidores MQTT
//    públicos e gratuitos (vários ao mesmo tempo, caso um esteja fora do ar),
//    criptografadas com AES-GCM; a chave e o canal saem do código da sala, e
//    quem não sabe o código não lê nem entra.
// 2) Depois, WebRTC direto entre os navegadores (sem servidor no meio): canal
//    "jogo" (sem retransmissão, para a entrada de cada quadro) e canal "ctrl"
//    (confiável, para o resto: lista da sala, save, avisos).

export const BROKERS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
  'wss://test.mosquitto.org:8081',
];
export const ICE = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

const enc = new TextEncoder(), dec = new TextDecoder();
const hex = (u8) => [...u8].map((b) => b.toString(16).padStart(2, '0')).join('');
export const idAleatorio = (n = 8) => hex(crypto.getRandomValues(new Uint8Array(n)));

// Código de sala: 6 letras/números fáceis de ditar (sem O/0 nem I/1).
const ALFABETO = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function novoCodigo() {
  const r = crypto.getRandomValues(new Uint8Array(6));
  return [...r].map((b) => ALFABETO[b % 32]).join('');
}
export function normalizaCodigo(s) {
  return String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
}

// ---------- MQTT 3.1.1 mínimo sobre WebSocket ----------
function junta(partes) {
  const n = partes.reduce((a, p) => a + p.length, 0);
  const o = new Uint8Array(n);
  let i = 0;
  for (const p of partes) { o.set(p, i); i += p.length; }
  return o;
}
const texto = (s) => { const b = enc.encode(s); return junta([Uint8Array.of(b.length >> 8, b.length & 255), b]); };
function pacote(tipo, partes) {
  const corpo = junta(partes);
  const tam = [];
  let n = corpo.length;
  do { let d = n % 128; n = Math.floor(n / 128); if (n) d |= 128; tam.push(d); } while (n);
  return junta([Uint8Array.of(tipo, ...tam), corpo]);
}

class Mqtt {
  constructor(url, topico, aoMsg) {
    this.url = url; this.ok = false; this.fechado = false;
    this.buf = new Uint8Array(0);
    this.pronto = new Promise((ok, erro) => { this._ok = ok; this._erro = erro; });
    let ws;
    try { ws = new WebSocket(url, ['mqtt']); } catch (e) { this._erro(e); return; }
    this.ws = ws;
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => {
      ws.send(pacote(0x10, [texto('MQTT'), Uint8Array.of(4, 0x02, 0, 30), texto('bm64-' + idAleatorio(6))]));
    };
    ws.onmessage = (ev) => {
      this.buf = junta([this.buf, new Uint8Array(ev.data)]);
      for (;;) {
        const b = this.buf;
        if (b.length < 2) break;
        let mult = 1, tam = 0, i = 1, d;
        do { if (i >= b.length) return; d = b[i++]; tam += (d & 127) * mult; mult *= 128; } while (d & 128);
        if (b.length < i + tam) break;
        const tipo = b[0], corpo = b.subarray(i, i + tam);
        this.buf = b.slice(i + tam);
        if ((tipo & 0xf0) === 0x20) {
          if (corpo[1] !== 0) { this._erro(new Error('recusado')); ws.close(); return; }
          ws.send(pacote(0x82, [Uint8Array.of(0, 1), texto(topico), Uint8Array.of(0)]));
        } else if ((tipo & 0xf0) === 0x90) {
          this.ok = true; this._ok(this);
        } else if ((tipo & 0xf0) === 0x30) {
          const lt = (corpo[0] << 8) | corpo[1];
          let p = 2 + lt;
          if ((tipo >> 1) & 3) p += 2;
          aoMsg(corpo.slice(p));
        }
      }
    };
    ws.onerror = () => this._erro(new Error('falhou'));
    ws.onclose = () => { this.ok = false; this.fechado = true; this._erro(new Error('fechou')); };
    this.ping = setInterval(() => { if (this.ok) ws.send(Uint8Array.of(0xc0, 0)); }, 20000);
  }
  publica(topico, dados) {
    if (this.ok) this.ws.send(pacote(0x30, [texto(topico), dados]));
  }
  fecha() {
    clearInterval(this.ping);
    try { if (this.ok) this.ws.send(Uint8Array.of(0xe0, 0)); this.ws.close(); } catch (e) { /* já fechou */ }
  }
}

// ---------- sinalização criptografada ----------
export class Sinal {
  static async cria(codigo, aoMsg) {
    const s = new Sinal();
    const base = await crypto.subtle.importKey('raw', enc.encode('bm64coop:' + codigo), 'PBKDF2', false, ['deriveBits']);
    const bits = new Uint8Array(await crypto.subtle.deriveBits(
      { name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode('bm64coop-sala-v1'), iterations: 150000 }, base, 512));
    s.chave = await crypto.subtle.importKey('raw', bits.slice(0, 32), 'AES-GCM', false, ['encrypt', 'decrypt']);
    s.topico = 'bm64coop/v1/' + hex(bits.slice(32, 48));
    s.eu = idAleatorio();
    s.vistos = new Set();
    s.aoMsg = aoMsg;
    s.conexoes = BROKERS.map((u) => new Mqtt(u, s.topico, (d) => s.chegou(d)));
    // Basta um servidor responder.
    await new Promise((ok, erro) => {
      let falhas = 0;
      const t = setTimeout(() => erro(new Error('Nenhum servidor de sinalização respondeu (internet bloqueada?).')), 12000);
      for (const c of s.conexoes) {
        c.pronto.then(() => { clearTimeout(t); ok(); }, () => {
          if (++falhas === s.conexoes.length) { clearTimeout(t); erro(new Error('Nenhum servidor de sinalização respondeu (internet bloqueada?).')); }
        });
      }
    });
    return s;
  }
  async envia(obj) {
    obj.de = this.eu;
    obj.mid = idAleatorio(6);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const c = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, this.chave, enc.encode(JSON.stringify(obj))));
    const dados = junta([iv, c]);
    for (const m of this.conexoes) m.publica(this.topico, dados);
  }
  async chegou(d) {
    if (d.length < 29) return;
    let obj;
    try {
      const p = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: d.subarray(0, 12) }, this.chave, d.subarray(12));
      obj = JSON.parse(dec.decode(p));
    } catch (e) { return; } // não é desta sala
    if (!obj || obj.de === this.eu || this.vistos.has(obj.mid)) return;
    this.vistos.add(obj.mid);
    if (obj.para && obj.para !== this.eu) return;
    this.aoMsg(obj);
  }
  fecha() { for (const m of this.conexoes) m.fecha(); }
}

// ---------- conexão direta ----------
function esperaIce(pc, ms) {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((ok) => {
    const t = setTimeout(ok, ms);
    pc.addEventListener('icegatheringstatechange', () => {
      if (pc.iceGatheringState === 'complete') { clearTimeout(t); ok(); }
    });
  });
}

// Um outro jogador. Eventos: aoAbrir, aoFechar(motivo), aoCtrl(obj),
// aoArquivo(ArrayBuffer), aoJogo(ArrayBuffer).
export class Par {
  constructor(id) {
    this.id = id;
    this.pc = new RTCPeerConnection({ iceServers: ICE });
    this.rtt = null; this.rtts = [];
    this.aberto = false; this.fechado = false;
    this.aoAbrir = () => {}; this.aoFechar = () => {}; this.aoCtrl = () => {};
    this.aoArquivo = () => {}; this.aoJogo = () => {};
    this.pc.onconnectionstatechange = () => {
      const e = this.pc.connectionState;
      if (e === 'failed' || e === 'closed') this.fecha(e === 'failed' ? 'a conexão caiu' : 'fechou');
      else if (e === 'disconnected') {
        clearTimeout(this.tDesc);
        this.tDesc = setTimeout(() => { if (this.pc.connectionState === 'disconnected') this.fecha('a conexão caiu'); }, 8000);
      }
    };
  }
  liga(jogo, ctrl) {
    this.jogo = jogo; this.ctrl = ctrl;
    jogo.binaryType = 'arraybuffer'; ctrl.binaryType = 'arraybuffer';
    let abertos = 0;
    const abriu = () => {
      if (++abertos < 2) return;
      this.aberto = true;
      this.tPing = setInterval(() => this.manda_ping(), 500);
      this.aoAbrir();
    };
    jogo.onopen = abriu; ctrl.onopen = abriu;
    if (jogo.readyState === 'open') abriu();
    if (ctrl.readyState === 'open') abriu();
    jogo.onmessage = (ev) => {
      const d = ev.data;
      const t = new Uint8Array(d, 0, 1)[0];
      if (t === 2) { // ping/pong
        const dv = new DataView(d);
        if (dv.getUint8(1) === 0) { dv.setUint8(1, 1); try { jogo.send(d); } catch (e) { /* */ } } else {
          const r = performance.now() - dv.getFloat64(2);
          this.rtts.push(r);
          if (this.rtts.length > 20) this.rtts.shift();
          const o = this.rtts.slice().sort((a, b) => a - b);
          this.rtt = o[Math.floor(o.length / 2)];
          this.rttMax = o[Math.floor(o.length * 0.9)];
        }
      } else this.aoJogo(d);
    };
    ctrl.onmessage = (ev) => {
      if (typeof ev.data === 'string') {
        let o; try { o = JSON.parse(ev.data); } catch (e) { return; }
        this.aoCtrl(o);
      } else this.aoArquivo(ev.data);
    };
    const fechou = () => this.fecha('a conexão fechou');
    jogo.onclose = fechou; ctrl.onclose = fechou;
  }
  manda_ping() {
    if (!this.aberto) return;
    const ab = new ArrayBuffer(10), dv = new DataView(ab);
    dv.setUint8(0, 2); dv.setUint8(1, 0); dv.setFloat64(2, performance.now());
    try { this.jogo.send(ab); } catch (e) { /* */ }
  }
  manda(obj) { if (this.aberto) try { this.ctrl.send(JSON.stringify(obj)); } catch (e) { /* */ } }
  mandaBin(ab) { if (this.aberto) try { this.ctrl.send(ab); } catch (e) { /* */ } }
  mandaJogo(ab) { if (this.aberto && this.jogo.readyState === 'open') this.jogo.send(ab); }
  // Arquivo grande em pedaços de 16 KB pelo canal confiável.
  async mandaArquivo(u8) {
    for (let i = 0; i < u8.length; i += 16384) {
      while (this.ctrl.bufferedAmount > 1 << 20) await new Promise((r) => setTimeout(r, 20));
      this.mandaBin(u8.slice(i, i + 16384).buffer);
    }
  }
  fecha(motivo) {
    if (this.fechado) return;
    this.fechado = true; this.aberto = false;
    clearInterval(this.tPing);
    try { this.pc.close(); } catch (e) { /* */ }
    this.aoFechar(motivo);
  }
}

// Anfitrião: abre a sala e aceita quem pedir para entrar.
// aoPedido(info) -> null (aceita) ou texto do motivo da recusa.
export async function abreSala(codigo, { versao, aoPedido, aoPar }) {
  const pares = new Map();
  const sinal = await Sinal.cria(codigo, async (m) => {
    if (m.t === 'quero') {
      let par = pares.get(m.de);
      if (par && (par.aberto || par.fechado)) return;
      if (!par) {
        if (m.versao !== versao) {
          sinal.envia({ t: 'recusa', para: m.de, motivo: 'Versões diferentes do mod: recarreguem a página (Ctrl+F5) os dois.' });
          return;
        }
        const recusa = aoPedido(m);
        if (recusa) { sinal.envia({ t: 'recusa', para: m.de, motivo: recusa }); return; }
        par = new Par(m.de);
        par.nome = String(m.nome || 'Jogador').slice(0, 20);
        par.semRom = !!m.semRom;
        pares.set(m.de, par);
        par.liga(par.pc.createDataChannel('jogo', { ordered: false, maxRetransmits: 0 }),
          par.pc.createDataChannel('ctrl', { ordered: true }));
        // Vídeo e som da tela do anfitrião (só para quem não tem a ROM; sem
        // trilha, nada é enviado). Já vai na oferta: não precisa renegociar.
        par.video = par.pc.addTransceiver('video', { direction: 'sendonly' });
        par.audio = par.pc.addTransceiver('audio', { direction: 'sendonly' });
        par.aoAbrir = () => aoPar(par);
        await par.pc.setLocalDescription(await par.pc.createOffer());
        await esperaIce(par.pc, 5000);
        par.ofertaPronta = true;
      }
      if (par.ofertaPronta) sinal.envia({ t: 'oferta', para: m.de, sdp: par.pc.localDescription.sdp });
    } else if (m.t === 'resposta') {
      const par = pares.get(m.de);
      if (par && par.pc.signalingState === 'have-local-offer') {
        try { await par.pc.setRemoteDescription({ type: 'answer', sdp: m.sdp }); } catch (e) { /* repetida */ }
      }
    }
  });
  return { sinal, fecha: () => sinal.fecha(), esquece: (id) => pares.delete(id) };
}

// Convidado: pede para entrar até o anfitrião responder.
export async function entraSala(codigo, { nome, versao, semRom }) {
  let par = null, recusa = null, tQuero, tResp, resposta = null;
  const sinal = await Sinal.cria(codigo, async (m) => {
    if (m.t === 'recusa') { recusa = m.motivo; return; }
    if (m.t !== 'oferta') return;
    if (!par) {
      clearInterval(tQuero);
      par = new Par(m.de);
      par.tela = new MediaStream();
      par.pc.ontrack = (ev) => {
        par.tela.addTrack(ev.track);
        // o mínimo de espera possível antes de mostrar cada quadro
        try { ev.receiver.jitterBufferTarget = 0; } catch (e) { /* navegador antigo */ }
        try { ev.receiver.playoutDelayHint = 0; } catch (e) { /* idem */ }
      };
      par.pc.ondatachannel = (ev) => {
        par[ev.channel.label] = ev.channel;
        if (par.jogo && par.ctrl && !par._ligado) { par._ligado = true; par.liga(par.jogo, par.ctrl); }
      };
      await par.pc.setRemoteDescription({ type: 'offer', sdp: m.sdp });
      await par.pc.setLocalDescription(await par.pc.createAnswer());
      await esperaIce(par.pc, 5000);
      resposta = par.pc.localDescription.sdp;
      tResp = setInterval(() => { if (!par.aberto) sinal.envia({ t: 'resposta', para: m.de, sdp: resposta }); }, 3000);
    }
    if (resposta) sinal.envia({ t: 'resposta', para: m.de, sdp: resposta });
  });
  const pede = () => sinal.envia({ t: 'quero', nome, versao, semRom: !!semRom });
  pede();
  tQuero = setInterval(pede, 2000);
  try {
    await new Promise((ok, erro) => {
      const t0 = Date.now();
      const v = setInterval(() => {
        if (recusa) { clearInterval(v); erro(new Error(recusa)); } else if (par && par.aberto) { clearInterval(v); ok(); } else if (par && par.fechado) {
          clearInterval(v); erro(new Error('Não deu para conectar direto com o anfitrião (a rede de algum dos dois bloqueia conexões diretas).'));
        } else if (Date.now() - t0 > (par ? 30000 : 25000)) {
          clearInterval(v);
          erro(new Error(par
            ? 'Achei a sala, mas a conexão direta não abriu (a rede de algum dos dois bloqueia).'
            : 'Sala não encontrada. Confira o código e se o anfitrião está com a página da sala aberta.'));
        }
      }, 200);
    });
  } finally {
    clearInterval(tQuero); clearInterval(tResp);
    sinal.fecha();
  }
  return par;
}
