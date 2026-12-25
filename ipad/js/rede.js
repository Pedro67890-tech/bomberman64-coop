// rede.js - o que só o navegador sabe fazer pela rede: WebSocket com os servidores de aviso (MQTT) e WebRTC com os amigos.
// Quem decide o que mandar é o motor (rede/sala.cpp e rede/ponte.cpp, o mesmo código do PC); aqui só se entrega.
const SERVIDORES = ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt', 'wss://test.mosquitto.org:8081/mqtt'];
const ICE = [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun.cloudflare.com:3478' }];

const enc = new TextEncoder();
function junta(...partes) {
  const o = new Uint8Array(partes.reduce((a, p) => a + p.length, 0));
  let i = 0;
  for (const p of partes) { o.set(p, i); i += p.length; }
  return o;
}
const texto = (s) => { const b = enc.encode(s); return junta(Uint8Array.of(b.length >> 8, b.length & 255), b); };
function pacote(tipo, ...partes) {
  const corpo = junta(...partes), tam = [];
  let n = corpo.length;
  do { const d = n & 127; n >>= 7; tam.push(n ? d | 128 : d); } while (n);
  return junta(Uint8Array.of(tipo, ...tam), corpo);
}

// MQTT 3.1.1 (QoS 0) com os três servidores ao mesmo tempo; basta um responder
export class Avisos {
  constructor(aoChegar) { this.aoChegar = aoChegar; this.con = []; this.servidores = SERVIDORES; }
  liga(assunto) {
    this.desliga();
    this.assunto = assunto;
    this.con = this.servidores.map((url) => ({ url, ok: false, tentativas: 0, fim: false }));
    for (const c of this.con) this.abre(c);
  }
  abre(c) {
    if (c.fim) return;
    let ws;
    try { ws = new WebSocket(c.url, ['mqtt']); } catch { this.denovo(c); return; }
    c.ws = ws; c.buf = new Uint8Array(0); c.ouvido = Date.now();
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => {
      const id = 'bm64-' + [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, '0')).join('');
      ws.send(pacote(0x10, texto('MQTT'), Uint8Array.of(4, 2, 0, 45), texto(id)));
    };
    ws.onmessage = (ev) => { c.ouvido = Date.now(); this.le(c, new Uint8Array(ev.data)); };
    ws.onclose = () => { if (c.ws === ws) { c.ok = false; clearInterval(c.ping); this.denovo(c); } };
    clearInterval(c.ping);
    c.ping = setInterval(() => {
      if (Date.now() - c.ouvido > (c.ok ? 70000 : 10000)) { ws.close(); if (c.ws === ws) { c.ws = null; c.ok = false; clearInterval(c.ping); this.denovo(c); } } else if (c.ok) ws.send(Uint8Array.of(0xC0, 0));
    }, 10000);
  }
  denovo(c) {
    if (c.fim) return;
    clearTimeout(c.espera);
    c.espera = setTimeout(() => this.abre(c), c.tentativas++ < 3 ? 1500 : 10000);
  }
  le(c, novo) {
    c.buf = c.buf.length ? junta(c.buf, novo) : novo;
    for (;;) {
      const b = c.buf;
      if (b.length < 2) return;
      let tam = 0, i = 1, s = 0, d;
      do { if (i >= b.length) return; d = b[i++]; tam += (d & 127) * 2 ** s; s += 7; } while (d & 128 && s < 28);
      if (tam > 65536) { c.ws.close(); return; }
      if (b.length < i + tam) return;
      const tipo = b[0], corpo = b.subarray(i, i + tam);
      c.buf = b.slice(i + tam);
      if ((tipo & 0xF0) === 0x20) {
        if (corpo[1]) { c.ws.close(); return; }
        c.ws.send(pacote(0x82, Uint8Array.of(0, 1), texto(this.assunto), Uint8Array.of(0)));
      } else if ((tipo & 0xF0) === 0x90) { c.ok = true; c.tentativas = 0; } else if ((tipo & 0xF0) === 0x30) {
        const p = 2 + (corpo[0] << 8 | corpo[1]) + ((tipo >> 1) & 3 ? 2 : 0);
        if (p <= corpo.length) this.aoChegar(corpo.slice(p));
      }
    }
  }
  publica(dados) {
    if (!this.con.length) return;
    const p = pacote(0x30, texto(this.assunto), dados);
    for (const c of this.con) if (c.ok && c.ws.readyState === 1) c.ws.send(p);
  }
  ligados() { return this.con.reduce((a, c) => a + (c.ok ? 1 : 0), 0); }
  desliga() {
    for (const c of this.con) {
      c.fim = true; clearInterval(c.ping); clearTimeout(c.espera);
      try { if (c.ok) c.ws.send(Uint8Array.of(0xE0, 0)); if (c.ws) c.ws.close(); } catch { /* já fechou */ }
    }
    this.con = [];
  }
}

// As conexões WebRTC, uma por pessoa; a chave é o número dela em duas metades (lo, hi)
const ABRINDO = 0, ABERTO = 1, MORTO = 2;
export class Canais {
  constructor(aoDado) { this.aoDado = aoDado; this.lig = new Map(); this.ice = ICE; }
  abre(lo, hi, oferece) {
    this.fecha(lo, hi);
    const c = { oferece, canal: null, caminhos: new Set(), remota: false, morta: false, fila: Promise.resolve() };
    this.lig.set(hi + ':' + lo, c);
    try { c.pc = new RTCPeerConnection({ iceServers: this.ice }); } catch (e) { c.morta = true; console.warn('WebRTC: ' + e.message); return; }
    c.pc.onconnectionstatechange = () => { if (c.pc.connectionState === 'failed' || c.pc.connectionState === 'closed') c.morta = true; };
    const escuta = (d) => {
      c.canal = d;
      d.binaryType = 'arraybuffer';
      d.onmessage = (ev) => { if (ev.data instanceof ArrayBuffer && this.lig.get(hi + ':' + lo) === c) this.aoDado(lo, hi, new Uint8Array(ev.data)); };
      d.onclose = () => { c.morta = true; };
    };
    if (oferece) {
      escuta(c.pc.createDataChannel('jogo', { ordered: false, maxRetransmits: 0 }));
      this.faz(c, () => c.pc.setLocalDescription());
    } else c.pc.ondatachannel = (ev) => escuta(ev.channel);
  }
  // uma coisa de cada vez: o navegador recusa pedidos fora de ordem
  faz(c, f) { c.fila = c.fila.then(() => (c.morta ? null : f())).catch((e) => { console.warn('WebRTC: ' + e.message); c.morta = true; }); }
  fecha(lo, hi) {
    const k = hi + ':' + lo, c = this.lig.get(k);
    if (!c) return;
    this.lig.delete(k);
    if (c.pc) setTimeout(() => { try { c.pc.close(); } catch { /* já fechou */ } }, 250);  // dá tempo de a despedida sair
  }
  estado(lo, hi) {
    const c = this.lig.get(hi + ':' + lo);
    if (!c || c.morta) return MORTO;
    return c.canal && c.canal.readyState === 'open' ? ABERTO : ABRINDO;
  }
  descricao(lo, hi) {
    const c = this.lig.get(hi + ':' + lo);
    return c && c.pc && c.pc.localDescription ? c.pc.localDescription.sdp : '';
  }
  doOutro(lo, hi, sdp) {
    const c = this.lig.get(hi + ':' + lo);
    if (!c || !c.pc) return;
    let base = '', mid = '0';
    const novos = [];
    for (const l of sdp.split(/\r?\n/)) {
      if (l.startsWith('a=candidate:')) { if (!c.caminhos.has(l) && c.caminhos.size < 40) { c.caminhos.add(l); novos.push(l.slice(2)); } } else if (l && l !== 'a=end-of-candidates') {
        if (l.startsWith('a=mid:')) mid = l.slice(6);
        base += l + '\r\n';
      }
    }
    if (!c.remota) {
      c.remota = true; c.mid = mid;
      this.faz(c, () => c.pc.setRemoteDescription({ type: c.oferece ? 'answer' : 'offer', sdp: base }));
      if (!c.oferece) this.faz(c, () => c.pc.setLocalDescription());
    }
    for (const n of novos) this.faz(c, () => c.pc.addIceCandidate({ candidate: n, sdpMid: c.mid, sdpMLineIndex: 0 }).catch(() => {}));  // um caminho torto não estraga os outros
  }
  envia(lo, hi, dados) {
    const c = this.lig.get(hi + ':' + lo);
    // fila grande = rede entupida: melhor perder do que chegar tarde
    if (c && c.canal && c.canal.readyState === 'open' && c.canal.bufferedAmount < 65536) try { c.canal.send(dados); } catch { /* fechando */ }
  }
}
