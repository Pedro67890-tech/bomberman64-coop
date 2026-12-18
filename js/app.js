// Página do co-op: ROM, sala (anfitrião/convidado), início sincronizado,
// verificação de dessincronia e o painel durante o jogo.
import * as Rom from './rom.js';
import { ligaEmulador, srmVazio, SRM } from './emu.js';
import { Lockstep, QUADRO_MS } from './lockstep.js';
import { abreSala, entraSala, novoCodigo, normalizaCodigo } from './rede.js';
import { Controle, pacoteEntrada, lePacoteEntrada } from './controle.js';

const $ = (s) => document.querySelector(s);
const ms = (q) => Math.round(q * QUADRO_MS) + ' ms';
const CICLO_HASH = 240; // a cada 4 s compara a RAM de todo mundo
const est = {
  versao: null, papel: null, codigo: null, porta: 0, nome: 'Jogador',
  jogadores: [],     // [{ porta, nome, par? }]
  sala: null, par: null, comecou: false, mod: null,
  ls: null, E: null, prontos: new Set(), hashes: new Map(), hashesRemotos: new Map(),
  atrasos: {}, cfg: null, dessinc: null, saiu: {},
};
window.BM = est; // para depurar pelo console

// ---------- utilidades da página ----------
function tela(qual) {
  for (const t of ['inicio', 'sala', 'jogo']) $('#tela-' + t).classList.toggle('escondido', t !== qual);
}
function estado(el, msg, tipo = '') {
  const e = $(el);
  e.textContent = msg;
  e.className = 'estado' + (tipo ? ' ' + tipo : '');
}
function aviso(html, ruim = false) {
  const a = $('#aviso');
  if (!html) { a.classList.add('escondido'); return; }
  a.innerHTML = html;
  a.className = ruim ? 'ruim' : '';
}
function baixa(nome, u8) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([u8], { type: 'application/octet-stream' }));
  a.download = nome;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
const lerParam = () => new URLSearchParams(location.hash.slice(1));

// ---------- ROM ----------
async function atualizaRom() {
  const tem = await Rom.temRom();
  $('#cartao-rom').classList.toggle('ok', tem);
  $('#botao-rom').classList.toggle('escondido', tem);
  $('#esquecer-rom').classList.toggle('escondido', !tem);
  if (tem) estado('#estado-rom', 'ROM conferida e guardada neste navegador ✓', 'bom');
  else estado('#estado-rom', 'Nenhuma ROM escolhida ainda.');
  return tem;
}
$('#arquivo-rom').addEventListener('change', async (ev) => {
  const f = ev.target.files[0];
  ev.target.value = '';
  if (!f) return;
  estado('#estado-rom', 'Conferindo…');
  try {
    const r = await Rom.confereArquivo(f, est.versao.sha256);
    await Rom.guardaBase(r);
    await atualizaRom();
  } catch (e) {
    estado('#estado-rom', e.message, 'ruim');
  }
});
$('#esquecer-rom').addEventListener('click', async () => {
  await Rom.esqueceRom();
  est.mod = null;
  atualizaRom();
});
async function preparaMod() {
  if (!est.mod) est.mod = await Rom.montaMod('mod/' + est.versao.patch, est.versao.sha256);
  return est.mod;
}

// ---------- save (.eep) ----------
// O save do anfitrião: cópia própria no IndexedDB deste site ('srm', gravada
// sempre que o save do jogo muda). O do EmulatorJS (/data/saves) fica de
// reserva para quem jogou antes desta cópia existir.
async function leSaveGuardado() {
  const meu = await Rom.pega('srm');
  if (meu instanceof Uint8Array && meu.length === SRM.tam) return meu;
  return leSaveEmulatorJS();
}
function leSaveEmulatorJS() {
  return new Promise((ok) => {
    let r;
    try { r = indexedDB.open('/data/saves'); } catch (e) { ok(null); return; }
    r.onerror = () => ok(null);
    r.onupgradeneeded = () => r.transaction.abort(); // não existe: não cria
    r.onsuccess = () => {
      const bd = r.result;
      try {
        const g = bd.transaction('FILE_DATA').objectStore('FILE_DATA').get('/data/saves/Mupen64Plus-Next/bm64coop.srm');
        g.onsuccess = () => { bd.close(); ok(g.result && g.result.contents ? new Uint8Array(g.result.contents) : null); };
        g.onerror = () => { bd.close(); ok(null); };
      } catch (e) { bd.close(); ok(null); }
    };
  });
}
$('#arquivo-eep').addEventListener('change', async (ev) => {
  const f = ev.target.files[0];
  ev.target.value = '';
  if (!f) return;
  let d = new Uint8Array(await f.arrayBuffer());
  if (d.length === SRM.tam) d = d.subarray(0, 0x200); // .srm do RetroArch
  if (d.length !== 512 && d.length !== 2048) {
    estado('#estado-save', 'Esse arquivo não parece um save .eep (tem que ter 512 bytes).', 'ruim');
    return;
  }
  await Rom.guarda('eep-importar', d.slice(0, 0x800));
  estado('#estado-save', 'Save importado ✓ Ele entra quando você criar a sala (o save antigo do navegador fica guardado como cópia).', 'bom');
});
$('#baixar-eep').addEventListener('click', async () => {
  const pend = await Rom.pega('eep-importar');
  const s = pend ? null : await leSaveGuardado();
  const eep = pend ? pend.subarray(0, 0x200) : s ? s.subarray(0, 0x200) : null;
  if (!eep) { estado('#estado-save', 'Ainda não tem save neste navegador.', 'aviso'); return; }
  baixa('BOMBERMAN64U2.eep', eep);
});
$('#jogo-baixar-eep').addEventListener('click', () => {
  if (!est.E) return;
  const s = est.E.leSrm();
  if (s) baixa(est.papel === 'anfitriao' ? 'BOMBERMAN64U2.eep' : 'BOMBERMAN64U2-sala.eep', s.subarray(0, 0x200));
});

// O save que vai para a partida (anfitrião): o do navegador, ou o importado.
async function escolheSrm(atual) {
  const pend = await Rom.pega('eep-importar');
  let s = atual && atual.length === SRM.tam ? atual.slice() : srmVazio();
  if (pend) {
    if (atual) await Rom.guarda('srm-anterior', atual);
    s.set(pend.subarray(0, Math.min(pend.length, SRM.eepromTam)), SRM.eeprom);
    await Rom.apaga('eep-importar');
  }
  await Rom.guarda('srm', s);
  return s;
}

// Anfitrião: grava a cópia do save quando o jogo salvar (a EEPROM mudar).
let ultimaEeprom = null;
async function guardaSaveSeMudou() {
  if (est.papel !== 'anfitriao' || !est.E || !est.E.gm) return;
  const s = est.E.leSrm();
  if (!s || s.length !== SRM.tam) return;
  const ee = s.subarray(0, SRM.eepromTam);
  if (ultimaEeprom && ee.every((b, i) => b === ultimaEeprom[i])) return;
  ultimaEeprom = ee.slice();
  await Rom.guarda('srm', s.slice());
}

// ---------- nome ----------
$('#nome').value = localStorage.getItem('bm64coop-nome') || '';
$('#nome').addEventListener('input', () => localStorage.setItem('bm64coop-nome', $('#nome').value.trim()));
const meuNome = () => ($('#nome').value.trim() || 'Jogador').slice(0, 16);

// ---------- sala: anfitrião ----------
$('#criar').addEventListener('click', () => criaSala());
$('#sozinho').addEventListener('click', async () => {
  if (!(await atualizaRom())) { estado('#estado-entrar', 'Escolha a ROM primeiro (passo 1).', 'ruim'); return; }
  est.papel = 'anfitriao'; est.porta = 0; est.nome = meuNome();
  est.jogadores = [{ porta: 0, nome: est.nome }];
  try { await preparaMod(); } catch (e) { estado('#estado-entrar', e.message, 'ruim'); return; }
  comecaAnfitriao();
});

async function criaSala(codigo) {
  if (!(await atualizaRom())) { estado('#estado-entrar', 'Escolha a ROM primeiro (passo 1).', 'ruim'); return; }
  est.papel = 'anfitriao'; est.porta = 0; est.nome = meuNome();
  est.codigo = codigo || novoCodigo();
  est.jogadores = [{ porta: 0, nome: est.nome }];
  estado('#estado-entrar', 'Abrindo a sala…');
  try {
    await preparaMod();
    est.sala = await abreSala(est.codigo, {
      versao: est.versao.sha256,
      aoPedido: () => (est.comecou ? 'A partida já começou. Peça para o anfitrião recomeçar a sala.'
        : est.jogadores.length >= 4 ? 'A sala está cheia (4 jogadores).' : null),
      aoPar: (par) => entrouConvidado(par),
    });
  } catch (e) { estado('#estado-entrar', e.message, 'ruim'); return; }
  history.replaceState(null, '', '#criar=' + est.codigo);
  estado('#estado-entrar', '');
  mostraSala();
}

function entrouConvidado(par) {
  if (est.comecou || est.jogadores.length >= 4) { par.manda({ t: 'recusa', motivo: 'A sala fechou.' }); par.fecha('recusado'); return; }
  const usadas = new Set(est.jogadores.map((j) => j.porta));
  par.porta = [1, 2, 3].find((p) => !usadas.has(p));
  est.jogadores.push({ porta: par.porta, nome: par.nome, par, tela: par.semRom });
  par.aoCtrl = (m) => msgDoConvidado(par, m);
  par.aoFechar = (motivo) => saiuConvidado(par, motivo);
  enviaSala();
  mostraSala();
}
function saiuConvidado(par, motivo) {
  est.sala && est.sala.esquece(par.id);
  if (!est.comecou) {
    est.jogadores = est.jogadores.filter((j) => j.par !== par);
    enviaSala(); mostraSala();
    return;
  }
  // Durante o jogo: a porta dele vira controle solto a partir do próximo
  // quadro que ninguém recebeu ainda (o anfitrião tem tudo o que ele mandou).
  if (est.saiu[par.porta] !== undefined) return;
  const desde = est.ls ? est.ls.contig[par.porta] + 1 : 0;
  est.saiu[par.porta] = desde;
  if (est.ls) { est.ls.encerraPorta(par.porta, desde); est.ls.removeLink(par.link); }
  est.prontos.add(par.porta);
  for (const j of est.jogadores) if (j.par && j.par !== par) j.par.manda({ t: 'sai', porta: par.porta, desde });
  avisoTemp(`${par.nome} saiu (${motivo}). O personagem dele fica parado.`);
  confereProntos();
}
function enviaSala() {
  const lista = est.jogadores.map((j) => ({ porta: j.porta, nome: j.nome, tela: !!j.tela }));
  for (const j of est.jogadores) {
    if (j.par) j.par.manda({ t: 'sala', jogadores: lista, suaPorta: j.porta, modo: $('#modo-atraso').value, atrasos: calculaAtrasos() });
  }
}

// Atraso de cada porta a partir do ping (90% pior) de cada convidado.
// Regra do lockstep: atraso(i) + atraso(j) >= ida-e-volta(i, j) em quadros;
// entre dois convidados a ida-e-volta passa pelo anfitrião (soma as duas).
// Quem vê a tela não roda o jogo: a entrada dele entra pelo anfitrião, com o
// atraso do anfitrião (só a ida e volta da rede, como no Parsec).
function calculaAtrasos() {
  const conv = est.jogadores.filter((j) => j.porta !== 0 && !j.tela);
  const at = {};
  if (!conv.length) { for (const j of est.jogadores) at[j.porta] = 0; return at; }
  const r = (j) => (j.par && (j.par.rttMax || j.par.rtt)) || 150;
  const M = 2;
  if ($('#modo-atraso').value === 'anfitriao') {
    at[0] = 1;
    for (const j of conv) at[j.porta] = Math.max(1, Math.ceil(r(j) / QUADRO_MS) - 1 + M);
  } else {
    const rs = conv.map(r).sort((a, b) => b - a);
    const pior = Math.max(rs[0], rs.length > 1 ? rs[0] + rs[1] : 0);
    const d = Math.max(1, Math.ceil(pior / 2 / QUADRO_MS) + M);
    for (const j of est.jogadores) at[j.porta] = d;
  }
  for (const j of est.jogadores) if (j.tela) at[j.porta] = at[0];
  return at;
}
$('#modo-atraso').addEventListener('change', () => { mostraSala(); enviaSala(); });

function mostraSala() {
  tela('sala');
  $('#sala-codigo').textContent = est.codigo || '';
  const anf = est.papel === 'anfitriao';
  const at = anf ? calculaAtrasos() : (est.atrasos || {});
  const ul = $('#lista');
  ul.innerHTML = '';
  for (const j of est.jogadores.slice().sort((a, b) => a.porta - b.porta)) {
    const li = document.createElement('li');
    let ping = j.porta === 0 ? 'anfitrião' : (anf && j.par && j.par.rtt != null ? Math.round(j.par.rtt) + ' ms de ida e volta' : '');
    if (j.tela) ping = (ping ? ping + ' · ' : '') + 'sem ROM: vê a tela do anfitrião';
    const eu = j.porta === est.porta ? ' (você)' : '';
    const atr = at[j.porta] != null && !j.tela ? ' · atraso ' + ms(at[j.porta]) : '';
    li.innerHTML = `<span><span class="p">P${j.porta + 1}</span>${esc(j.nome)}${eu}</span><span class="fraco">${ping}${atr}</span>`;
    ul.appendChild(li);
  }
  $('#cartao-atraso').classList.toggle('escondido', !anf && !est.jogadores.length);
  $('#modo-atraso').disabled = !anf;
  if (!anf && est.modo) $('#modo-atraso').value = est.modo;
  $('#comecar').classList.toggle('escondido', !anf);
  $('#dica-sala').classList.toggle('escondido', !anf);
  if (!anf) estado('#estado-sala', 'Esperando o anfitrião começar…');
  else estado('#estado-sala', est.jogadores.length > 1 ? '' : 'Pode começar sozinho também; ninguém entra depois de começar.', 'fraco');
  const n = est.jogadores.length;
  estado('#estado-atraso', n > 1 ? 'O atraso sai do ping medido agora (atualiza sozinho).' : 'Quando alguém entrar, o atraso aparece aqui.');
}
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
setInterval(() => { if (!$('#tela-sala').classList.contains('escondido') && est.papel === 'anfitriao') { mostraSala(); enviaSala(); } }, 1000);

$('#copiar-link').addEventListener('click', async () => {
  const link = location.origin + location.pathname + '#sala=' + est.codigo;
  try { await navigator.clipboard.writeText(link); $('#copiado').textContent = 'Copiado: ' + link; } catch (e) { $('#copiado').textContent = link; }
});
$('#sair-sala').addEventListener('click', () => { history.replaceState(null, '', location.pathname); location.reload(); });

// ---------- sala: convidado ----------
$('#entrar').addEventListener('click', () => entra());
$('#codigo').addEventListener('keydown', (e) => { if (e.key === 'Enter') entra(); });
async function entra() {
  const codigo = normalizaCodigo($('#codigo').value);
  if (codigo.length !== 6) { estado('#estado-entrar', 'O código tem 6 letras/números.', 'ruim'); return; }
  // Sem ROM também entra: vê a tela do anfitrião (o jogo só roda no PC dele).
  est.semRom = !(await atualizaRom());
  est.papel = 'convidado'; est.codigo = codigo; est.nome = meuNome();
  $('#entrar').disabled = true; $('#criar').disabled = true;
  estado('#estado-entrar', 'Procurando a sala ' + codigo + '…');
  try {
    if (!est.semRom) await preparaMod();
    const par = await entraSala(codigo, { nome: est.nome, versao: est.versao.sha256, semRom: est.semRom });
    est.par = par;
    par.aoCtrl = (m) => msgDoAnfitriao(m);
    par.aoArquivo = (ab) => recebePedacoSrm(ab);
    par.aoFechar = (motivo) => caiuAnfitriao(motivo);
    history.replaceState(null, '', '#sala=' + codigo);
    estado('#estado-entrar', est.semRom ? 'Conectado! Sem ROM: você vai ver a tela do anfitrião.' : 'Conectado! Esperando a lista da sala…', 'bom');
  } catch (e) {
    estado('#estado-entrar', e.message, 'ruim');
  } finally {
    $('#entrar').disabled = false; $('#criar').disabled = false;
  }
}
function caiuAnfitriao(motivo) {
  if (!est.comecou) {
    tela('inicio');
    estado('#estado-entrar', 'A conexão com o anfitrião caiu (' + motivo + ').', 'ruim');
    return;
  }
  if (est.ls) est.ls.ativo = false;
  if (est.controle) est.controle.para();
  aviso('<b>A conexão com o anfitrião caiu.</b><br>A partida acabou para você. Para voltar, o anfitrião precisa recomeçar a sala.<br><br><button onclick="location.reload()">Voltar ao início</button>', true);
}

function msgDoAnfitriao(m) {
  if (m.t === 'sala') {
    est.jogadores = m.jogadores; est.porta = m.suaPorta; est.modo = m.modo; est.atrasos = m.atrasos;
    if (!est.comecou) mostraSala();
  } else if (m.t === 'recusa') {
    tela('inicio'); estado('#estado-entrar', m.motivo, 'ruim');
  } else if (m.t === 'comeca' && m.tela) {
    est.cfg = m.cfg; est.comecou = true;
    tela('jogo');
    assisteTela();
  } else if (m.t === 'comeca') {
    est.cfg = m.cfg;
    est.srmRecebendo = { tam: m.srmTam, sha: m.srmSha, partes: [], recebido: 0 };
    est.comecou = true;
    tela('jogo');
    $('#painel-titulo').textContent = 'Recebendo o save do anfitrião…';
  } else if (m.t === 'vai') {
    if (est.ls) est.ls.comeca(performance.now());
  } else if (m.t === 'sai') {
    if (est.ls) est.ls.encerraPorta(m.porta, m.desde);
    est.saiu[m.porta] = m.desde;
    const j = est.jogadores.find((x) => x.porta === m.porta);
    avisoTemp(`${j ? j.nome : 'P' + (m.porta + 1)} saiu. O personagem dele fica parado.`);
  } else if (m.t === 'atraso') {
    est.atrasos[m.porta] = m.d;
  } else if (m.t === 'dessinc') {
    mostraDessinc(m.n);
  } else if (m.t === 'recomeca') {
    recarrega('#sala=' + est.codigo + '&auto=1');
  } else if (m.t === 'erro') {
    avisoTemp(m.msg);
  }
}
async function recebePedacoSrm(ab) {
  const r = est.srmRecebendo;
  if (!r || r.pronto) return;
  r.partes.push(new Uint8Array(ab)); r.recebido += ab.byteLength;
  if (r.recebido < r.tam) return;
  r.pronto = true;
  const srm = new Uint8Array(r.tam);
  let o = 0;
  for (const p of r.partes) { srm.set(p, o); o += p.length; }
  if ((await Rom.sha256(srm)) !== r.sha) { aviso('O save chegou errado. Recarregue a página e peça para o anfitrião recomeçar.', true); return; }
  ligaJogo(srm);
}

// ---------- começo da partida ----------
$('#comecar').addEventListener('click', () => comecaAnfitriao());
async function comecaAnfitriao() {
  if (est.comecou) return;
  est.comecou = true;
  if (est.sala) { est.sala.fecha(); est.sala = null; } // ninguém mais entra
  est.atrasos = calculaAtrasos();
  est.cfg = {
    portas: est.jogadores.map((j) => j.porta).sort(),
    atrasos: est.atrasos,
    nomes: Object.fromEntries(est.jogadores.map((j) => [j.porta, j.nome])),
  };
  tela('jogo');
  $('#painel-titulo').textContent = 'Preparando o save…';
  // O save da partida é o do anfitrião (ou o .eep importado) e vai para todos.
  const srm = await escolheSrm(await leSaveGuardado());
  const sha = await Rom.sha256(srm);
  for (const j of est.jogadores) {
    if (!j.par) continue;
    if (j.tela) { j.par.manda({ t: 'comeca', cfg: est.cfg, tela: true }); est.prontos.add(j.porta); continue; }
    j.par.manda({ t: 'comeca', cfg: est.cfg, srmTam: srm.length, srmSha: sha });
    j.par.mandaArquivo(srm);
  }
  ligaJogo(srm);
}

// srm: o save da partida (igual em todos os PCs).
function ligaJogo(srm) {
  const anf = est.papel === 'anfitriao';
  const cfg = est.cfg;
  $('#painel-titulo').textContent = 'Ligando o jogo…';
  $('#recomecar').classList.toggle('escondido', !anf || !est.codigo);
  const ls = new Lockstep({
    portas: cfg.portas, minha: est.porta, atraso: cfg.atrasos[est.porta] || 0,
    aplica: (p, i, v) => est.E.aplica(p, i, v),
  });
  est.ls = ls;
  if (anf) {
    for (const j of est.jogadores) {
      if (!j.par) continue;
      if (j.tela) {
        // A entrada de quem vê a tela entra aqui, como se fosse um controle deste PC.
        ls.adicionaLocal(j.porta);
        let ultimoSeq = 0;
        j.par.aoJogo = (ab) => {
          if (new Uint8Array(ab, 0, 1)[0] !== 3) return;
          const { seq, v } = lePacoteEntrada(ab);
          if (seq <= ultimoSeq) return; // chegou fora de ordem
          ultimoSeq = seq;
          ls.entradaExtra(j.porta, v);
        };
        continue;
      }
      const link = { porta: j.porta, envia: (ab) => j.par.mandaJogo(ab) };
      j.par.link = link;
      ls.adicionaLink(link);
      j.par.aoJogo = (ab) => {
        ls.recebe(link, ab);
        // repassa na hora para os outros convidados (não espera o próximo quadro)
        const agora = performance.now();
        for (const l of ls.links) if (l !== link) ls.enviaPara(l, agora);
      };
    }
  } else {
    const link = { porta: 0, envia: (ab) => est.par.mandaJogo(ab) };
    est.par.link = link;
    ls.adicionaLink(link);
    est.par.aoJogo = (ab) => ls.recebe(link, ab);
  }
  // Mantém os acks andando com a aba em segundo plano ou o jogo parado.
  setInterval(() => ls.enviaSeParado(performance.now()), 50);

  let hashAtual = 0;
  est.E = ligaEmulador({
    rom: est.mod,
    nome: anf ? 'bm64coop' : 'bm64coop-sala',
    srm: () => srm,
    pre: () => ls.passo(performance.now()),
    post: () => {
      const f = ls.quadro;
      ls.depois();
      if (f === 60) { const b = est.E.achaRam(258801664); if (b < 0) console.warn('RDRAM não encontrada: sem verificação de dessincronia'); }
      const k = f % CICLO_HASH;
      if (k === 0) hashAtual = 0x811c9dc5 | 0;
      if (k < 8 && f >= CICLO_HASH) hashAtual = est.E.hashRam(k, hashAtual);
      if (k === 7 && f >= CICLO_HASH) registraHash(Math.floor(f / CICLO_HASH), (hashAtual >>> 0).toString(16), est.porta);
    },
    entrada: (i, v) => ls.entrada(i, v),
    aoComecar: () => {
      $('#painel-titulo').textContent = 'Esperando todos carregarem…';
      if (anf) { comecaTransmissao(); est.prontos.add(0); confereProntos(); } else est.par.manda({ t: 'pronto' });
    },
    aoErro: (msg) => {
      aviso('Erro no emulador: ' + esc(msg), true);
      if (!anf && est.par) est.par.manda({ t: 'erro', msg: est.nome + ': erro no emulador (' + msg + ')' });
    },
  });
  setInterval(atualizaPainel, 250);
  if (anf) { ultimaEeprom = srm.subarray(0, SRM.eepromTam).slice(); setInterval(guardaSaveSeMudou, 5000); }
}

// ---------- transmissão da tela (para quem não tem a ROM) ----------
function comecaTransmissao() {
  const telas = est.jogadores.filter((j) => j.tela && j.par);
  if (!telas.length) return;
  const emu = est.E.emu;
  let st;
  try { st = emu.collectScreenRecordingMediaTracks(emu.canvas, 60); } catch (e) {
    console.warn('sem som na transmissão', e);
    st = emu.canvas.captureStream(60);
  }
  const v = st && st.getVideoTracks()[0], a = st && st.getAudioTracks()[0];
  if (!v) { avisoTemp('Não consegui capturar a tela para quem está sem ROM.'); return; }
  v.contentHint = 'motion';
  for (const j of telas) {
    j.par.video.sender.replaceTrack(v).then(() => ajustaVideo(j.par.video.sender));
    if (a) j.par.audio.sender.replaceTrack(a);
  }
}
async function ajustaVideo(sender) {
  const p = sender.getParameters();
  if (!p.encodings || !p.encodings.length) p.encodings = [{}];
  const h = est.E.emu.canvas.height || 480;
  p.encodings[0].maxBitrate = 5000000;
  p.encodings[0].maxFramerate = 60;
  p.encodings[0].scaleResolutionDownBy = Math.max(1, h / 720);
  p.degradationPreference = 'maintain-framerate';
  try { await sender.setParameters(p); } catch (e) { console.warn('parâmetros do vídeo', e); }
}

// Quem não tem a ROM: mostra o vídeo do anfitrião e manda só o controle.
function assisteTela() {
  $('#jogo').classList.add('escondido');
  const v = $('#video');
  v.classList.remove('escondido');
  v.srcObject = est.par.tela;
  const toca = () => v.play().then(() => aviso(null)).catch(() => {
    aviso('Clique aqui para ligar a imagem e o som.');
    $('#aviso').onclick = () => { $('#aviso').onclick = null; toca(); };
  });
  toca();
  $('#painel-titulo').textContent = 'Vendo a tela do anfitrião';
  $('#linha-atraso').classList.add('escondido');
  $('#jogo-baixar-eep').classList.add('escondido');
  let seq = 0, atual = new Uint16Array(9);
  const manda = () => est.par.mandaJogo(pacoteEntrada(++seq, atual));
  est.controle = new Controle((e) => { atual = e; manda(); });
  setInterval(manda, 50); // o canal do jogo não retransmite: repete o estado
  setInterval(() => {
    const r = est.par.rtt != null ? Math.round(est.par.rtt) + ' ms de ida e volta' : 'medindo…';
    const img = v.videoWidth ? `${v.videoWidth}×${v.videoHeight}` : 'esperando a imagem…';
    $('#painel-jogadores').innerHTML = `Ping: ${r}<br><span class="fraco">Imagem: ${img} · teclado ou controle deste PC</span>`;
  }, 500);
}

function confereProntos() {
  if (est.papel !== 'anfitriao' || !est.ls || est.ls.ativo) return;
  if (!est.cfg.portas.every((p) => est.prontos.has(p))) return;
  for (const j of est.jogadores) if (j.par) j.par.manda({ t: 'vai' });
  est.ls.comeca(performance.now());
}

function msgDoConvidado(par, m) {
  if (m.t === 'pronto') { est.prontos.add(par.porta); confereProntos(); } else if (m.t === 'h') {
    registraHash(m.n, m.h, par.porta);
  } else if (m.t === 'atraso') {
    est.atrasos[par.porta] = m.d;
    for (const j of est.jogadores) if (j.par && j.par !== par) j.par.manda(m);
  } else if (m.t === 'erro') {
    avisoTemp(m.msg);
  }
}

// ---------- verificação de dessincronia ----------
function registraHash(n, h, porta) {
  if (est.papel !== 'anfitriao') { if (porta === est.porta) est.par.manda({ t: 'h', n, h }); return; }
  if (!est.hashes.has(n)) est.hashes.set(n, {});
  const reg = est.hashes.get(n);
  reg[porta] = h;
  const valores = Object.values(reg);
  if (valores.some((v) => v !== valores[0]) && !est.dessinc) {
    est.dessinc = n;
    for (const j of est.jogadores) if (j.par) j.par.manda({ t: 'dessinc', n });
    mostraDessinc(n);
  }
  for (const k of est.hashes.keys()) if (k < n - 30) est.hashes.delete(k);
}
function mostraDessinc(n) {
  const anf = est.papel === 'anfitriao';
  aviso(`<b>Os jogos ficaram diferentes</b> (dessincronizou por volta de ${Math.round(n * CICLO_HASH / 60)} s de jogo).<br>
    O que cada um vê pode não bater mais. O progresso salvo no jogo continua.<br><br>
    ${anf ? '<button id="aviso-recomecar">Recomeçar a sala</button> <button class="secundario" id="aviso-fechar">Continuar assim</button>'
    : 'O anfitrião pode recomeçar a sala. <button class="secundario" id="aviso-fechar">Fechar</button>'}`, true);
  const r = $('#aviso-recomecar');
  if (r) r.onclick = recomecaSala;
  $('#aviso-fechar').onclick = () => aviso(null);
}
async function recomecaSala() {
  await guardaSaveSeMudou();
  for (const j of est.jogadores) if (j.par) j.par.manda({ t: 'recomeca' });
  recarrega('#criar=' + est.codigo + '&auto=1');
}
$('#recomecar').addEventListener('click', () => {
  if (confirm('Recomeçar a sala? Todos voltam para a sala e o jogo liga de novo (vale o que estiver salvo no jogo).')) recomecaSala();
});
function recarrega(hash) {
  aviso('Recomeçando…');
  setTimeout(() => { location.hash = hash; location.reload(); }, 1500);
}

// ---------- painel ----------
let tAviso;
function avisoTemp(msg) {
  aviso(esc(msg));
  clearTimeout(tAviso);
  tAviso = setTimeout(() => { if (!est.dessinc) aviso(null); }, 6000);
}
$('#minimizar').addEventListener('click', () => {
  const p = $('#painel');
  p.classList.toggle('minimizado');
  $('#minimizar').textContent = p.classList.contains('minimizado') ? '+' : '–';
});
function mudaAtraso(d) {
  const ls = est.ls;
  if (!ls) return;
  ls.atraso = Math.max(0, Math.min(60, ls.atraso + d));
  est.atrasos[est.porta] = ls.atraso;
  const m = { t: 'atraso', porta: est.porta, d: ls.atraso };
  if (est.papel === 'anfitriao') { for (const j of est.jogadores) if (j.par) j.par.manda(m); } else est.par.manda(m);
}
$('#atraso-menos').addEventListener('click', () => mudaAtraso(-1));
$('#atraso-mais').addEventListener('click', () => mudaAtraso(+1));

function atualizaPainel() {
  const ls = est.ls;
  if (!ls) return;
  const solo = est.cfg.portas.length === 1;
  $('#linha-atraso').classList.toggle('escondido', solo);
  if (ls.ativo) $('#painel-titulo').textContent = solo ? 'Jogando sozinho' : 'Sala ' + (est.codigo || '');
  $('#meu-atraso').textContent = ls.atraso + ' quadros (' + ms(ls.atraso) + ')';
  const linhas = [];
  for (const p of est.cfg.portas) {
    if (solo) break;
    const nome = est.cfg.nomes[p] || 'P' + (p + 1);
    let info = '';
    if (est.papel === 'anfitriao') {
      const j = est.jogadores.find((x) => x.porta === p);
      if (j && j.par && j.par.rtt != null) info = Math.round(j.par.rtt) + ' ms';
    } else if (p === 0 && est.par && est.par.rtt != null) info = Math.round(est.par.rtt) + ' ms';
    if (est.saiu[p] !== undefined) info = 'saiu';
    else if (est.jogadores.some((x) => x.porta === p && x.tela)) info = (info ? info + ' · ' : '') + 'vê a tela';
    const at = p === est.porta ? ls.atraso : est.atrasos[p];
    linhas.push(`<span class="p">P${p + 1}</span>${esc(nome)}${p === est.porta ? ' (você)' : ''} <span class="fraco">${info}${at != null ? ' · atraso ' + at : ''}</span>`);
  }
  $('#painel-jogadores').innerHTML = linhas.join('<br>');
  let esp = '';
  if (ls.ativo && ls.esperandoPorta >= 0 && performance.now() - ls.esperandoDesde > 400) {
    esp = 'Esperando ' + esc(est.cfg.nomes[ls.esperandoPorta] || 'P' + (ls.esperandoPorta + 1)) + '…';
  } else if (!ls.ativo && est.E && est.E.gm) esp = 'Esperando todos carregarem…';
  $('#esperando').innerHTML = esp;
}

// Salva ao sair ou trocar de aba.
document.addEventListener('visibilitychange', () => { if (document.hidden) guardaSaveSeMudou(); });
window.addEventListener('beforeunload', () => { guardaSaveSeMudou(); });

// ---------- início ----------
(async () => {
  if (!window.isSecureContext || !crypto.subtle) {
    estado('#estado-rom', 'Abra o site pelo endereço https:// (assim o navegador libera o que o jogo precisa).', 'ruim');
    return;
  }
  if (typeof RTCPeerConnection !== 'function') estado('#estado-entrar', 'Este navegador não tem WebRTC: só dá para jogar sozinho.', 'aviso');
  try {
    est.versao = await (await fetch('mod/versao.json', { cache: 'no-cache' })).json();
  } catch (e) {
    estado('#estado-rom', 'Não consegui carregar os arquivos do site. Recarregue a página.', 'ruim');
    return;
  }
  const tem = await atualizaRom();
  const q = lerParam();
  if (q.get('sala')) $('#codigo').value = normalizaCodigo(q.get('sala'));
  if (q.get('auto')) {
    if (q.get('criar') && tem) criaSala(normalizaCodigo(q.get('criar')));
    else if (q.get('sala')) entra();
  }
})();
