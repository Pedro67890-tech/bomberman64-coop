// cofre.js - a ROM e o jogo salvo da pessoa ficam só neste aparelho (IndexedDB). A ROM é conferida aqui, recebe o mod na
// memória, e nunca sai daqui.
const ORIGINAL = '96f641120471a1d5dab848dffdeeeeb7c4002333a06763ae20e14af72126efd8';

export async function sha256(...partes) {
  const u = partes.length === 1 ? partes[0] : new Uint8Array(await new Blob(partes).arrayBuffer());
  return new Uint8Array(await crypto.subtle.digest('SHA-256', u));
}
const hex = (u) => [...u].map((b) => b.toString(16).padStart(2, '0')).join('');

let aberto = null;
function bd() {
  if (!aberto) aberto = new Promise((ok, erro) => {
    const r = indexedDB.open('bm64motor', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('coisas');
    r.onsuccess = () => ok(r.result);
    r.onerror = () => { aberto = null; erro(r.error); };
  });
  return aberto;
}
async function transacao(modo, f) {
  const b = await bd();
  return new Promise((ok, erro) => {
    const t = b.transaction('coisas', modo), r = f(t.objectStore('coisas'));
    t.oncomplete = () => ok(r && r.result);
    t.onerror = t.onabort = () => erro(t.error);
  });
}
export const guarda = (k, v) => transacao('readwrite', (s) => s.put(v, k));
export const pega = (k) => transacao('readonly', (s) => s.get(k));
export const apaga = (k) => transacao('readwrite', (s) => s.delete(k));

// .z64 (normal), .v64 (bytes trocados de dois em dois) e .n64 (de quatro em quatro)
function paraZ64(a) {
  const m = (a[0] << 24 | a[1] << 16 | a[2] << 8 | a[3]) >>> 0;
  if (m === 0x80371240) return a;
  const o = new Uint8Array(a.length);
  if (m === 0x37804012) { for (let i = 0; i + 1 < a.length; i += 2) { o[i] = a[i + 1]; o[i + 1] = a[i]; } return o; }
  if (m === 0x40123780) { for (let i = 0; i + 3 < a.length; i += 4) { o[i] = a[i + 3]; o[i + 1] = a[i + 2]; o[i + 2] = a[i + 1]; o[i + 3] = a[i]; } return o; }
  return null;
}
async function abreZip(u) {
  const d = new DataView(u.buffer, u.byteOffset, u.byteLength);
  let f = u.length - 22;
  while (f >= 0 && d.getUint32(f, true) !== 0x06054b50) f--;
  if (f < 0) throw new Error('Não consegui abrir esse zip. Extraia a ROM e escolha ela.');
  let p = d.getUint32(f + 16, true), melhor = null;
  for (let n = d.getUint16(f + 10, true); n-- && p + 46 <= u.length && d.getUint32(p, true) === 0x02014b50;) {
    const ln = d.getUint16(p + 28, true), nome = new TextDecoder().decode(u.subarray(p + 46, p + 46 + ln));
    const x = { metodo: d.getUint16(p + 10, true), comp: d.getUint32(p + 20, true), tam: d.getUint32(p + 24, true), local: d.getUint32(p + 42, true), rom: /\.(z64|n64|v64)$/i.test(nome) };
    if (!melhor || (x.rom && !melhor.rom) || (x.rom === melhor.rom && x.tam > melhor.tam)) melhor = x;
    p += 46 + ln + d.getUint16(p + 30, true) + d.getUint16(p + 32, true);
  }
  if (!melhor) throw new Error('Esse zip está vazio.');
  const i = melhor.local + 30 + d.getUint16(melhor.local + 26, true) + d.getUint16(melhor.local + 28, true), dados = u.subarray(i, i + melhor.comp);
  if (!melhor.metodo) return dados.slice();
  if (melhor.metodo !== 8) throw new Error('Esse zip usa uma compressão que o navegador não abre. Extraia a ROM e escolha ela.');
  return new Uint8Array(await new Response(new Blob([dados]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
}

export function aplicaIps(rom, d) {
  if (new TextDecoder().decode(d.subarray(0, 5)) !== 'PATCH') throw new Error('O mod veio com defeito. Recarregue a página.');
  const o = rom.slice();
  for (let i = 5; i + 3 <= d.length;) {
    if (d[i] === 0x45 && d[i + 1] === 0x4F && d[i + 2] === 0x46) break;
    const p = d[i] << 16 | d[i + 1] << 8 | d[i + 2], n = d[i + 3] << 8 | d[i + 4];
    if (!n || p + n > o.length) throw new Error('O mod veio com defeito. Recarregue a página.');
    o.set(d.subarray(i + 5, i + 5 + n), p);
    i += 5 + n;
  }
  return o;
}

// Confere o arquivo escolhido e devolve a ROM original em .z64; o erro já vem explicado
export async function confereRom(arquivo) {
  if (arquivo.size > 80e6) throw new Error('Este arquivo é grande demais para ser a ROM (ela tem 16 MB).');
  let u = new Uint8Array(await arquivo.arrayBuffer());
  if (u[0] === 0x50 && u[1] === 0x4B) u = await abreZip(u);
  if (u[0] === 0x37 && u[1] === 0x7A && u[2] === 0xBC) throw new Error('Este arquivo é .7z. Extraia a ROM de dentro dele e escolha a ROM.');
  const z = u.length === 1 << 24 ? paraZ64(u) : null;
  if (!z) throw new Error('Este arquivo não é uma ROM de Bomberman 64: The Second Attack (tem de ter 16 MB).');
  if (hex(await sha256(z)) === ORIGINAL) return z;
  const id = String.fromCharCode(...z.subarray(0x3B, 0x3F));
  if (!id.startsWith('NBV')) throw new Error('Este arquivo é a ROM de outro jogo. Precisa ser a de Bomberman 64: The Second Attack.');
  if (id[3] !== 'E') throw new Error('Esta não é a versão americana. O jogo usa a americana (USA).');
  throw new Error('Esta ROM está modificada ou com defeito. Precisa ser a americana original, sem mod (o mod já vem aqui).');
}

// ROM original + mod, conferida; e a chave que abre o motor (sem a ROM ele não abre)
export async function montaRom(base, ips, esperado) {
  const r = aplicaIps(base, ips);
  if (hex(await sha256(r)) !== esperado) throw new Error('O mod não encaixou na ROM. Recarregue a página.');
  return r;
}
export async function abreMotor(cifrado, rom) {
  const chave = await crypto.subtle.importKey('raw', await sha256(new TextEncoder().encode('bm64 motor web v1'), rom), 'AES-GCM', false, ['decrypt']);
  const gz = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: cifrado.subarray(0, 12) }, chave, cifrado.subarray(12));
  return new Response(new Blob([gz]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}
