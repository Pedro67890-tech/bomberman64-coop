// ROM: cada jogador escolhe a própria ROM americana uma vez. Ela é conferida,
// guardada só neste navegador (IndexedDB) e recebe o patch do mod na hora de
// jogar. Nada da ROM sai do computador.

export const SHA_BASE = '96f641120471a1d5dab848dffdeeeeb7c4002333a06763ae20e14af72126efd8';

export async function sha256(u8) {
  const h = await crypto.subtle.digest('SHA-256', u8);
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ---------- IndexedDB (arquivos deste site) ----------
let bdAberto = null;
function bd() {
  if (!bdAberto) {
    bdAberto = new Promise((ok, erro) => {
      const r = indexedDB.open('bm64coop', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('arquivos');
      r.onsuccess = () => ok(r.result);
      r.onerror = () => erro(r.error);
    });
  }
  return bdAberto;
}
export async function guarda(chave, valor) {
  const b = await bd();
  return new Promise((ok, erro) => {
    const t = b.transaction('arquivos', 'readwrite');
    t.objectStore('arquivos').put(valor, chave);
    t.oncomplete = () => ok();
    t.onerror = () => erro(t.error);
  });
}
export async function pega(chave) {
  const b = await bd();
  return new Promise((ok, erro) => {
    const r = b.transaction('arquivos').objectStore('arquivos').get(chave);
    r.onsuccess = () => ok(r.result);
    r.onerror = () => erro(r.error);
  });
}
export async function apaga(chave) {
  const b = await bd();
  return new Promise((ok, erro) => {
    const t = b.transaction('arquivos', 'readwrite');
    t.objectStore('arquivos').delete(chave);
    t.oncomplete = () => ok();
    t.onerror = () => erro(t.error);
  });
}

// ---------- formatos ----------
// .z64 (normal), .v64 (bytes trocados de 2 em 2) e .n64 (palavras invertidas).
export function paraZ64(a) {
  if (a.length < 0x1000) return null;
  const m = ((a[0] << 24) | (a[1] << 16) | (a[2] << 8) | a[3]) >>> 0;
  if (m === 0x80371240) return a;
  const out = new Uint8Array(a.length);
  if (m === 0x37804012) {
    for (let i = 0; i + 1 < a.length; i += 2) { out[i] = a[i + 1]; out[i + 1] = a[i]; }
    return out;
  }
  if (m === 0x40123780) {
    for (let i = 0; i + 3 < a.length; i += 4) {
      out[i] = a[i + 3]; out[i + 1] = a[i + 2]; out[i + 2] = a[i + 1]; out[i + 3] = a[i];
    }
    return out;
  }
  return null;
}

// Lê a ROM de dentro de um .zip (sem bibliotecas: deflate pelo navegador).
async function abreZip(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let fim = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65558); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { fim = i; break; }
  }
  if (fim < 0) throw new Error('Não consegui abrir esse .zip.');
  const n = dv.getUint16(fim + 10, true);
  let p = dv.getUint32(fim + 16, true);
  const itens = [];
  for (let k = 0; k < n && p + 46 <= u8.length; k++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const ln = dv.getUint16(p + 28, true), lx = dv.getUint16(p + 30, true), lc = dv.getUint16(p + 32, true);
    itens.push({
      metodo: dv.getUint16(p + 10, true), comp: dv.getUint32(p + 20, true),
      tam: dv.getUint32(p + 24, true), local: dv.getUint32(p + 42, true),
      nome: new TextDecoder().decode(u8.subarray(p + 46, p + 46 + ln)),
    });
    p += 46 + ln + lx + lc;
  }
  const roms = itens.filter((e) => /\.(z64|n64|v64|rom|bin)$/i.test(e.nome));
  const e = (roms.length ? roms : itens).sort((a, b) => b.tam - a.tam)[0];
  if (!e) throw new Error('O .zip está vazio.');
  const ini = e.local + 30 + dv.getUint16(e.local + 26, true) + dv.getUint16(e.local + 28, true);
  const dados = u8.subarray(ini, ini + e.comp);
  if (e.metodo === 0) return dados.slice();
  if (e.metodo === 8 && typeof DecompressionStream === 'function') {
    const s = new Blob([dados]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(s).arrayBuffer());
  }
  throw new Error('Esse .zip usa uma compressão que o navegador não abre. Extraia a ROM e escolha o .z64.');
}

function nomeInterno(z) {
  return new TextDecoder('latin1').decode(z.subarray(0x20, 0x34)).trim();
}
function idJogo(z) {
  return new TextDecoder('latin1').decode(z.subarray(0x3b, 0x3f));
}

// Confere o arquivo escolhido. Devolve a ROM base (z64) ou lança um erro com
// uma explicação para a pessoa.
export async function confereArquivo(arquivo, shaMod) {
  let u8 = new Uint8Array(await arquivo.arrayBuffer());
  if (u8[0] === 0x50 && u8[1] === 0x4b && u8[2] === 3 && u8[3] === 4) u8 = await abreZip(u8);
  if (u8[0] === 0x37 && u8[1] === 0x7a && u8[2] === 0xbc) {
    throw new Error('Esse arquivo é .7z: extraia a ROM primeiro e escolha o .z64 (ou .n64/.v64).');
  }
  const z = paraZ64(u8);
  if (!z) throw new Error('Isso não parece uma ROM de Nintendo 64.');
  const sha = await sha256(z);
  if (sha === SHA_BASE) return { base: z };
  if (shaMod && sha === shaMod) return { mod: z };
  const id = idJogo(z), nome = nomeInterno(z);
  if (id === 'NBVJ') throw new Error('Essa é a versão japonesa (Baku Bomberman 2). Precisa da americana: Bomberman 64 - The Second Attack (USA).');
  if (id === 'NBVE') throw new Error('Essa é a americana, mas está modificada (ou é outro dump). Precisa da ROM original sem patch nenhum.');
  if (id.startsWith('NBV')) throw new Error(`Essa é outra versão do jogo (${id}). Precisa da americana (USA), código NBVE.`);
  if (/BOMBERMAN/i.test(nome)) throw new Error(`Esse é o ${nome}, não o The Second Attack americano.`);
  throw new Error(`Essa ROM não é o Bomberman 64 - The Second Attack (USA) (nome interno: "${nome || '?'}").`);
}

export function aplicaIps(rom, ips) {
  const d = new Uint8Array(ips);
  if (String.fromCharCode(...d.subarray(0, 5)) !== 'PATCH') throw new Error('patch IPS inválido');
  let out = new Uint8Array(rom.length);
  out.set(rom);
  const garante = (fim) => {
    if (fim <= out.length) return;
    const n = new Uint8Array(fim); n.set(out); out = n;
  };
  let i = 5;
  while (i + 3 <= d.length) {
    const off = (d[i] << 16) | (d[i + 1] << 8) | d[i + 2]; i += 3;
    if (off === 0x454f46) break; // "EOF"
    const n = (d[i] << 8) | d[i + 1]; i += 2;
    if (n) { garante(off + n); out.set(d.subarray(i, i + n), off); i += n; } else {
      const rl = (d[i] << 8) | d[i + 1], v = d[i + 2]; i += 3;
      garante(off + rl); out.fill(v, off, off + rl);
    }
  }
  return out;
}

// Guarda a ROM base e monta a ROM do mod (patch baixado deste site). Se a
// pessoa escolheu direto a ROM já com o mod, ela é usada enquanto o mod não mudar.
export async function guardaBase(r) {
  if (r.base) { await guarda('rom-base', r.base); await apaga('rom-mod'); } else await guarda('rom-mod', r.mod);
}
export async function temRom() {
  const b = (await pega('rom-base')) || (await pega('rom-mod'));
  return b instanceof Uint8Array && b.length > 0x1000;
}
export async function esqueceRom() { await apaga('rom-base'); await apaga('rom-mod'); }
export async function montaMod(urlPatch, shaEsperado) {
  const base = await pega('rom-base');
  if (!base) {
    const pronto = await pega('rom-mod');
    if (pronto && (await sha256(pronto)) === shaEsperado) return pronto;
    throw new Error('Escolha a ROM original (americana) de novo: o mod foi atualizado.');
  }
  const r = await fetch(urlPatch, { cache: 'no-cache' });
  if (!r.ok) throw new Error('Não consegui baixar o patch do mod (erro ' + r.status + ').');
  const mod = aplicaIps(base, await r.arrayBuffer());
  if ((await sha256(mod)) !== shaEsperado) throw new Error('O patch baixado não bateu com a versão do mod. Recarregue a página (Ctrl+F5).');
  return mod;
}
