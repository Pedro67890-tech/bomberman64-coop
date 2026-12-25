// app.js - a página: ROM, menu, sala e ajustes. O jogo mora em motor.js.
import { Tela } from './tela.js';
import { Som } from './som.js';
import { Motor } from './motor.js';
import { Controles, Toque } from './controles.js';
import * as cofre from './cofre.js';

const $ = (id) => document.getElementById(id);
const FASE = { FORA: 0, PROCURANDO: 1, BATENDO: 2, ENTRANDO: 3, JOGANDO: 4 };
const NO_IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const NA_TELA_DE_INICIO = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: fullscreen)').matches;
const CONGELA = NO_IOS || /Android/.test(navigator.userAgent);  // para a página quando a tela apaga ou outro aplicativo abre
const QUALIDADES = [[2, 1], [3, 4], [4, 4]];  // vezes 320x240 e suavização

// ---------------------------------------------------------------- ajustes deste aparelho
const cfg = { nome: '', volume: 0.8, botoes: 'auto', tamanho: 1, forca: 0.55, imagem: 'auto', codigo: '', pessoa: null };
try { Object.assign(cfg, JSON.parse(localStorage.getItem('bm64') || '{}')); } catch { /* começa do zero */ }
if (!Array.isArray(cfg.pessoa)) cfg.pessoa = [...crypto.getRandomValues(new Uint32Array(2))];  // quem cai e volta recebe o mesmo controle
const grava = () => { try { localStorage.setItem('bm64', JSON.stringify(cfg)); } catch { /* navegação privada */ } };
grava();

const som = new Som(), controles = new Controles();
som.volume = cfg.volume;
let tela, motor = null, toque, versao, pagina = 'abrindo', aberto = true, sit = { fase: 0, pessoas: [], avisos: [] }, jogou = false, nivel = 2, trava = null, entrouEm = 0;

// ---------------------------------------------------------------- páginas
function mostra(p) {
  pagina = p;
  for (const s of document.querySelectorAll('#menu > section')) s.hidden = s.id !== 'p-' + p;
  $('menu').scrollTop = 0;
  if (p === 'inicio') {
    $('jogar').textContent = jogou || sit.fase ? 'Continuar' : 'Jogar';
    $('ir-amigos').textContent = sit.fase === FASE.JOGANDO ? 'Ver a sala' : 'Jogar com amigos';
    const n = controles.aparelhos().length;
    $('inicio-controle').textContent = n ? (n === 1 ? '1 controle ligado.' : n + ' controles ligados.') : navigator.maxTouchPoints ? 'Dá para jogar com os botões na tela. Um controle Bluetooth também funciona.' : 'Teclado: setas andam, X = A (bomba), C = B, Z = Z, Enter = START. Um controle também funciona.';
  }
  if (p === 'ajustes') $('l-pessoas').hidden = sit.fase !== 0;
}
function erro(titulo, texto) { $('erro-tit').textContent = titulo; $('erro-txt').textContent = texto; aberto = true; $('menu').hidden = false; mostra('erro'); }
function abre(p = sit.fase ? 'amigos' : 'inicio') {
  if (!motor || pagina === 'erro' || pagina === 'rom' || pagina === 'abrindo') return;
  aberto = true; $('menu').hidden = false; $('fecha').hidden = false;
  controles.solta(true); if (toque) toque.larga();
  mostra(p); arruma();
}
function fecha() {
  if (!motor || pagina === 'erro' || pagina === 'rom' || pagina === 'abrindo') return;
  aberto = false; $('menu').hidden = true; jogou = true;
  if (document.activeElement) document.activeElement.blur();
  controles.solta(false); arruma();
}
function recado(t, cor = 'var(--verde)') {
  const d = document.createElement('div');
  d.textContent = t; d.style.setProperty('--cor', cor);
  $('recados').append(d); setTimeout(() => d.remove(), 4600);
}

// ---------------------------------------------------------------- tamanho das coisas
function arruma() {
  const L = innerWidth, A = innerHeight, cs = getComputedStyle(document.documentElement), pe = L < A;
  void cs;
  let w = L, h = L * 3 / 4;
  if (h > A) { h = A; w = A * 4 / 3; }
  const c = $('tela');
  c.style.width = w + 'px'; c.style.height = h + 'px';
  const px = Math.min(devicePixelRatio || 1, 3), lim = QUALIDADES[nivel][0] * 320 * 1.5;
  const cw = Math.max(320, Math.round(Math.min(w * px, lim))), ch = Math.round(cw * 3 / 4);
  if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; if (motor) motor.redesenha = true; }
  document.body.classList.toggle('em-pe', pe);
  const comControle = controles.usou === 'controle' || controles.usou === 'teclado';
  const mostraToque = motor && !aberto && cfg.botoes !== 'nunca' && (cfg.botoes === 'sempre' || (navigator.maxTouchPoints > 0 && !comControle));
  if (toque) { toque.el.hidden = !mostraToque; if (mostraToque) toque.arruma(); }
  $('abre').hidden = !motor || aberto;
}
function poeQualidade(n) {
  nivel = n; [tela.escala, tela.amostras] = QUALIDADES[n];
  arruma(); if (motor) motor.redesenha = true;
}

// ---------------------------------------------------------------- abrir
function falta() {
  const fnTchau = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 96, 0, 0, 3, 2, 1, 0, 10, 6, 1, 4, 0, 18, 0, 11]);  // uma função com return_call
  if (!window.isSecureContext || !crypto.subtle) return 'Abra pelo endereço que começa com https.';
  if (typeof WebAssembly !== 'object' || !WebAssembly.validate(fnTchau) || typeof DecompressionStream !== 'function' || typeof AudioWorkletNode !== 'function')
    return NO_IOS ? 'Este iPad precisa do iPadOS 18.2 ou mais novo. Veja em Ajustes, Geral, Atualização de Software.' : 'Este navegador é antigo demais. Atualize ou use o Chrome, o Edge ou o Safari mais novo.';
  if (typeof RTCPeerConnection !== 'function') return 'Este navegador não tem WebRTC, que o jogo online usa.';
  return '';
}
async function baixa(url, total, passo) {
  const r = await fetch(url);
  if (!r.ok) throw new Error('Não consegui baixar o jogo (erro ' + r.status + '). Confira a internet.');
  const partes = [], le = r.body.getReader();
  let n = 0;
  for (;;) {
    const { done, value } = await le.read();
    if (done) break;
    partes.push(value); n += value.length; if (passo) passo(n / total);
  }
  const o = new Uint8Array(n);
  let i = 0;
  for (const p of partes) { o.set(p, i); i += p.length; }
  return o;
}
async function comeca() {
  mostra('abrindo'); $('abrindo-txt').textContent = 'Abrindo...'; $('abrindo-barra').hidden = true;
  const f = falta();
  if (f) return erro('Não dá para abrir aqui', f);
  try {
    versao = await (await fetch('jogo/versao.json', { cache: 'no-cache' })).json();
  } catch { return erro('Sem conexão', 'Não consegui falar com o site. Confira a internet.'); }
  let base = null;
  try { base = await cofre.pega('rom'); } catch { /* navegação privada: escolhe de novo a cada vez */ }
  if (!base) {
    $('dica-inicio').hidden = !NO_IOS || NA_TELA_DE_INICIO;
    return mostra('rom');
  }
  return carrega(base);
}
async function carrega(base) {
  mostra('abrindo'); $('abrindo-txt').textContent = 'Preparando o jogo...'; $('abrindo-barra').hidden = false;
  const barra = $('abrindo-barra').firstElementChild;
  try {
    const q = '?' + versao.motor.sha;
    const [cifrado, ips] = await Promise.all([baixa('jogo/motor.bin' + q, versao.motor.tam, (x) => { barra.style.width = Math.min(100, x * 100) + '%'; }), baixa('jogo/mod.ips?' + versao.mod.slice(0, 12), 1)]);
    const rom = await cofre.montaRom(base, ips, versao.mod);
    const modulo = await WebAssembly.compile(await cofre.abreMotor(cifrado, rom));
    let salvo = null;
    try { salvo = await cofre.pega('salvo'); } catch { /* sem cofre */ }
    tela = tela || new Tela($('tela'));
    const m = new Motor(tela, som);
    m.botoes = () => controles.le();
    m.aoSalvar = (b) => cofre.guarda('salvo', b).catch(() => recado('Não consegui guardar o jogo salvo neste aparelho', 'var(--vermelho)'));
    m.aoCair = () => erro('O jogo parou', 'Aconteceu um erro. O jogo salvo está guardado: toque para abrir de novo.');
    await m.liga(modulo, rom, salvo, controles.jogadores);
    if (m.versao !== versao.sala) console.warn('versão da sala: ' + m.versao + ' e o site diz ' + versao.sala);
    motor = m;
    poeQualidade(cfg.imagem === 'auto' ? 2 : +cfg.imagem);
    tela.aoPerder = () => { motor.redesenha = true; };
    motor.comeca();
    $('versao').textContent = 'Versão ' + versao.versao + ', sala ' + m.versao;
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    pagina = 'inicio'; controles.solta(true);
    $('dica-inicio2').hidden = !NO_IOS || NA_TELA_DE_INICIO;
    const h = /^#([A-Za-z2-9]{6})$/.exec(location.hash);
    if (h) { $('codigo').value = h[1].toUpperCase(); abre('amigos'); } else abre('inicio');
    $('fecha').hidden = true;
  } catch (e) {
    console.error(e);
    erro('Não consegui abrir o jogo', e.message);
  }
}

// ---------------------------------------------------------------- a sala na tela
const limpaCodigo = (s) => { const c = s.toUpperCase().replace(/[\s-]/g, ''); return /^[A-HJ-NP-Z2-9]{6}$/.test(c) ? c : ''; };
function atualizaAmigos() {
  const f = sit.fase, dentro = f === FASE.JOGANDO;
  $('a-fora').hidden = f !== FASE.FORA; $('a-entrando').hidden = f === FASE.FORA || dentro; $('a-dentro').hidden = !dentro;
  if (f === FASE.FORA) {
    const m = ['', 'Vocês estão com versões diferentes do jogo. Peguem todos a mais nova: aqui, basta fechar e abrir de novo.', 'A sala está cheia: já tem 4 pessoas jogando.', 'O anfitrião tirou você desta sala.'][sit.motivo] || '';
    $('a-motivo').hidden = !m; $('a-motivo').textContent = m;
    const nome = $('nome').value.trim(), cod = limpaCodigo($('codigo').value), cru = $('codigo').value.replace(/[\s-]/g, '');
    $('criar').disabled = !nome; $('entrar').disabled = !nome || !cod;
    const d = !nome ? 'Escreva seu nome para criar ou entrar.' : cru.length >= 6 && !cod ? 'Esse código não existe: são 6 letras ou números, sem I, O, 0 e 1.' : '';
    $('a-dica').hidden = !d; $('a-dica').textContent = d;
  } else if (!dentro) {
    $('e-sala').textContent = 'Sala ' + sit.codigo;
    const passo = f - 1, s = sit.ms / 1000;
    document.querySelectorAll('.passos li').forEach((li, i) => { li.className = i < passo ? 'foi' : i === passo ? 'vai' : ''; });
    $('e-porc').textContent = passo === 2 && sit.total ? Math.floor(100 * sit.baixado / sit.total) + '%' : '';
    const d = passo === 0 && !sit.servidores && s > 6 ? 'Não estou conseguindo falar com a internet. Confira a sua conexão.'
      : passo === 0 && s > 8 ? 'Ninguém respondeu ainda. Confira o código e se a sala está aberta no aparelho de quem criou.'
      : passo === 1 && s > 12 ? 'Os aparelhos ainda não conseguiram se falar. Precisa ter na sala pelo menos um PC com o pacote novo do jogo. Se já tem, tente outra rede (por exemplo, o 4G).' : '';
    $('e-dica').hidden = !d; $('e-dica').textContent = d;
  } else {
    $('d-codigo').textContent = sit.codigo;
    $('d-dica').textContent = sit.anfitriao ? 'Passe o código para os seus amigos. Dá para entrar a qualquer hora, até no meio da partida.' : 'Se você cair, é só entrar de novo com o mesmo código: o seu controle volta para você.';
    $('d-atraso').textContent = sit.pessoas.length > 1 ? 'Resposta dos botões: ' + Math.round(sit.atraso * 1000 / 60) + ' ms, igual para todos. Muda sozinha conforme a conexão.' : 'Dentro de uma fase, cada amigo aperta qualquer botão e o Bomberman dele aparece.';
    const chave = JSON.stringify(sit.pessoas.map((p) => [p.no, p.nome, p.portas, p.pronto, p.caminho, p.por, Math.round(p.ping / 5), p.anfitriao])) + sit.anfitriao + tirar;
    if (chave !== gente) { gente = chave; $('d-gente').replaceChildren(...sit.pessoas.map(linhaDeGente)); }
  }
}
let gente = '', tirar = -1;
function linhaDeGente(p) {
  const li = document.createElement('li'), cria = (n, t, c) => { const e = document.createElement(n); if (t) e.textContent = t; if (c) e.className = c; return e; };
  for (let i = 0; i < 4; i++) if (p.portas >> i & 1) li.append(cria('i', String(i + 1), 'p' + i));
  const d = cria('div'), l = cria('span');
  l.append(cria('b', p.nome || 'Sem nome'));
  if (p.eu) l.append(cria('mark', 'você'));
  if (p.anfitriao) l.append(cria('mark', 'anfitrião', 'anf'));
  const s = [!p.pronto ? (p.caminho ? 'pegando a partida...' : 'ligando os aparelhos...') : !p.portas ? 'assistindo (os 4 controles estão ocupados)' : ''];
  if (!p.eu && p.caminho && p.ping >= 0) s.push(Math.round(p.ping) + ' ms');
  if (p.caminho === 2) s.push('passando por ' + p.por);
  d.append(l, cria('small', s.filter(Boolean).join(', ')));
  li.append(d);
  if (sit.anfitriao && !p.eu) {
    const b = cria('button', tirar === p.no ? 'Tirar mesmo?' : 'Tirar', tirar === p.no ? 'perigo' : '');
    b.onclick = () => { if (tirar === p.no) { motor.tira(p.no); tirar = -1; } else { tirar = p.no; setTimeout(() => { tirar = -1; }, 4000); } };
    li.append(b);
  }
  return li;
}
function avisa(a) {
  const n = a.nome || 'Alguém', eu = sit.pessoas.find((p) => p.eu);
  const minha = eu && a.no === eu.no;
  if (a.tipo === 1 && !minha) recado(n + ' entrou na partida');
  else if (a.tipo === 2) recado(n + ' saiu', 'var(--laranja)');
  else if (a.tipo === 3) recado(n + ' caiu. Pode voltar com o mesmo código.', 'var(--laranja)');
  else if (a.tipo === 4) recado(minha ? 'Você é o novo anfitrião' : n + ' é o novo anfitrião', 'var(--azul)');
}
function entra(cria) {
  const nome = $('nome').value.trim().slice(0, 16), codigo = cria ? motor.codigoNovo() : limpaCodigo($('codigo').value);
  if (!nome || !codigo) return;
  cfg.nome = nome; if (!cria) cfg.codigo = codigo;
  grava(); if (document.activeElement) document.activeElement.blur();
  entrouEm = Date.now(); gente = '';
  motor.entra(codigo, nome, cfg.pessoa, cria);
  olha();
}
// Cinco vezes por segundo: lê a sala, atualiza o que aparece e cuida do resto
let faseAntes = 0, lentos = 0, vistos = { dobro: 0, tiques: 0 };
function olha() {
  if (!motor || motor.parado) return;
  sit = motor.situacao();
  for (const a of sit.avisos) avisa(a);
  if (sit.fase !== faseAntes) {
    if (sit.fase === FASE.JOGANDO && faseAntes !== FASE.JOGANDO && !sit.anfitriao && aberto && Date.now() - entrouEm < 120000) fecha();  // entrou: direto para o jogo
    if (sit.fase === FASE.FORA && faseAntes && !aberto) abre('amigos');
    faseAntes = sit.fase;
  }
  if (aberto && pagina === 'amigos') atualizaAmigos();
  const e = $('espera'), t = sit.esperando_ms > 500 ? (sit.esperando ? 'Esperando ' + sit.esperando + '...' : 'Esperando a conexão...') : !aberto && sit.fase && sit.fase !== FASE.JOGANDO ? 'Voltando para a sala...' : '';
  e.hidden = !t; if (t) e.textContent = t;
  motor.pausado = aberto && !sit.fase && jogou;
  arrumaSePreciso();
  vigiaImagem();
  const quer = !aberto || sit.fase;
  if (quer && !trava && navigator.wakeLock && !document.hidden) { trava = 'pedindo'; navigator.wakeLock.request('screen').then((w) => { trava = w; w.addEventListener('release', () => { trava = null; }); }).catch(() => { trava = null; }); }
}
let usouAntes = '';
function arrumaSePreciso() { if (controles.usou !== usouAntes) { usouAntes = controles.usou; arruma(); } }
// Imagem automática: se o aparelho não acompanha 60 por segundo, baixa um degrau
function vigiaImagem() {
  const m = motor.medidas;
  if (cfg.imagem !== 'auto' || document.hidden || nivel === 0) { vistos = { dobro: m.dobro, tiques: m.tiques }; return; }
  const t = m.tiques - vistos.tiques;
  if (t < 120) return;
  lentos = (m.dobro - vistos.dobro) / t > 0.12 ? lentos + 1 : 0;
  vistos = { dobro: m.dobro, tiques: m.tiques };
  if (lentos >= 3) { lentos = 0; poeQualidade(nivel - 1); }
}

// ---------------------------------------------------------------- ligações
$('abre').onclick = () => abre();
$('fecha').onclick = fecha;
controles.aoMenu = () => (aberto ? fecha() : abre());
$('jogar').onclick = fecha; $('d-jogar').onclick = fecha;
$('ir-amigos').onclick = () => { $('nome').value = cfg.nome; if (!$('codigo').value) $('codigo').value = cfg.codigo; mostra('amigos'); atualizaAmigos(); };
$('ir-ajustes').onclick = () => mostra('ajustes');
for (const b of document.querySelectorAll('[data-ir]')) b.onclick = () => mostra(b.dataset.ir);
$('nome').oninput = $('codigo').oninput = () => atualizaAmigos();
$('nome').onkeydown = (e) => { if (e.key === 'Enter') $('nome').blur(); };
$('codigo').onkeydown = (e) => { if (e.key === 'Enter') entra(false); };
$('criar').onclick = () => entra(true);
$('entrar').onclick = () => entra(false);
$('cancelar').onclick = $('d-sair').onclick = () => { motor.sai(); olha(); atualizaAmigos(); };
$('copiar').onclick = async () => {
  try { await navigator.clipboard.writeText(sit.codigo); $('copiar').textContent = 'Copiado ✓'; } catch { $('copiar').textContent = 'Anote o código'; }
  setTimeout(() => { $('copiar').textContent = 'Copiar código'; }, 2000);
};
$('erro-de-novo').onclick = () => location.reload();
$('arq-rom').onchange = async (e) => {
  const a = e.target.files[0]; e.target.value = '';
  if (!a) return;
  $('rom-erro').hidden = true; som.acorda();
  mostra('abrindo'); $('abrindo-txt').textContent = 'Conferindo a ROM...'; $('abrindo-barra').hidden = true;
  try {
    const base = await cofre.confereRom(a);
    await cofre.guarda('rom', base).catch(() => {});
    await carrega(base);
  } catch (x) { mostra('rom'); $('rom-erro').hidden = false; $('rom-erro').textContent = x.message; }
};
const liga = (id, k, f) => { const e = $(id); e.value = cfg[k]; e.oninput = () => { cfg[k] = e.type === 'range' ? +e.value : e.value; grava(); f(cfg[k]); }; };
liga('volume', 'volume', (v) => som.poeVolume(v));
liga('botoes', 'botoes', () => arruma());
liga('tamanho', 'tamanho', (v) => { toque.tamanho = v; });
liga('forca', 'forca', (v) => { toque.forca = v; });
liga('imagem', 'imagem', (v) => poeQualidade(v === 'auto' ? 2 : +v));
$('pessoas').onchange = (e) => { controles.jogadores = +e.target.value; motor.poeJogadores(controles.jogadores); };
$('reiniciar').onclick = () => { if (!sit.fase) { motor.reinicia(); jogou = false; fecha(); } else recado('Saia da sala primeiro', 'var(--laranja)'); };
$('trocar-rom').onclick = async (e) => {
  if (e.target.dataset.certo) { await cofre.apaga('rom').catch(() => {}); location.reload(); return; }
  e.target.dataset.certo = '1'; e.target.textContent = 'Esquecer mesmo?';
  setTimeout(() => { delete e.target.dataset.certo; e.target.textContent = 'Esquecer a ROM'; }, 4000);
};
$('salvo-sai').onclick = async () => {
  motor.guarda(true);
  const s = await cofre.pega('salvo').catch(() => null);
  if (!s) return recado('Ainda não há jogo salvo aqui', 'var(--laranja)');
  const arq = new File([s], 'Bomberman 64 Second Attack.eep', { type: 'application/octet-stream' });
  if (NO_IOS && navigator.canShare && navigator.canShare({ files: [arq] })) { navigator.share({ files: [arq] }).catch(() => {}); return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(arq); a.download = arq.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
};
$('salvo-entra').onchange = async (e) => {
  const a = e.target.files[0]; e.target.value = '';
  if (!a) return;
  const b = new Uint8Array(await a.arrayBuffer());
  if (b.length !== 512 && b.length !== 2048) return recado('Esse arquivo não é um salvo deste jogo (.eep)', 'var(--vermelho)');
  if (sit.fase) return recado('Saia da sala primeiro', 'var(--laranja)');
  motor.aoSalvar = null;  // o que está rodando não pode gravar por cima
  await cofre.guarda('salvo', b.slice(0, 512));
  location.reload();
};

toque = new Toque($('toque'), controles);
toque.tamanho = cfg.tamanho; toque.forca = cfg.forca; toque.arruma();
for (const n of ['touchend', 'pointerup', 'keydown']) addEventListener(n, () => { if (motor) som.acorda(); }, { passive: true });
for (const n of ['gesturestart', 'dblclick', 'contextmenu']) document.addEventListener(n, (e) => { if (!(e.target instanceof HTMLInputElement)) e.preventDefault(); });
addEventListener('resize', arruma);
addEventListener('orientationchange', () => setTimeout(arruma, 300));
document.addEventListener('visibilitychange', () => { if (!motor) return; if (document.hidden) { if (CONGELA) motor.cochila(); motor.guarda(true); } else { trava = null; motor.acorda(); if (som.ctx) som.acorda(); } });
addEventListener('pagehide', () => { if (motor) motor.guarda(true); });
setInterval(olha, 200);
arruma();
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.search === '?sw')) {
  const tinha = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js').catch(() => {});
  // saiu versão nova enquanto o menu está aberto e ninguém jogou ainda: já abre nela
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (tinha && !jogou && !sit.fase && pagina !== 'amigos') location.reload(); });
}
window.BM = { get motor() { return motor; }, get sit() { return sit; }, controles, som, get tela() { return tela; }, abre, fecha, cfg };  // para os testes e para investigar um problema
comeca();
