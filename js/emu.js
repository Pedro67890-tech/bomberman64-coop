// Liga o EmulatorJS (núcleo mupen64plus_next em WebAssembly) do jeito que o
// netplay precisa:
// - determinístico: as mesmas opções do núcleo do RMG do netplay e
//   audio_sync = false (com o áudio sincronizado, o RetroArch mede o tempo
//   real e dois navegadores divergem em poucos quadros);
// - quadro a quadro pelo lockstep: o preMainLoop do Emscripten devolve false
//   e o quadro não roda enquanto falta a entrada de alguém;
// - a entrada local (teclado, controle, toque) não vai direto ao núcleo: vai
//   para o lockstep, que aplica a de todos no mesmo quadro em todo PC.

export const OPCOES_NUCLEO = {
  'mupen64plus-CountPerOp': '1',
  'mupen64plus-cpucore': 'cached_interpreter',
  'mupen64plus-ForceDisableExtraMem': 'False',
  'mupen64plus-EnableCopyColorToRDRAM': 'Off',
  'mupen64plus-EnableCopyDepthToRDRAM': 'Off',
  'mupen64plus-ThreadedRenderer': 'False',
  'mupen64plus-pak1': 'none', 'mupen64plus-pak2': 'none',
  'mupen64plus-pak3': 'none', 'mupen64plus-pak4': 'none',
};

// Teclado e controle padrão (cada um pode trocar no botão de controle).
// Índices do EmulatorJS no N64: 0 A, 1 B, 3 Start, 4-7 direcional, 10 L,
// 11 R, 12 Z, 16-19 analógico, 20-23 botões C.
export const CONTROLES_PADRAO = {
  0: {
    0: { value: 'x', value2: 'BUTTON_1' },
    1: { value: 'z', value2: 'BUTTON_3' },
    3: { value: 'enter', value2: 'START' },
    4: { value: 't', value2: 'DPAD_UP' },
    5: { value: 'g', value2: 'DPAD_DOWN' },
    6: { value: 'f', value2: 'DPAD_LEFT' },
    7: { value: 'h', value2: 'DPAD_RIGHT' },
    10: { value: 'q', value2: 'LEFT_TOP_SHOULDER' },
    11: { value: 'w', value2: 'RIGHT_TOP_SHOULDER' },
    12: { value: 'a', value2: 'LEFT_BOTTOM_SHOULDER' },
    16: { value: 'right arrow', value2: 'LEFT_STICK_X:+1' },
    17: { value: 'left arrow', value2: 'LEFT_STICK_X:-1' },
    18: { value: 'down arrow', value2: 'LEFT_STICK_Y:+1' },
    19: { value: 'up arrow', value2: 'LEFT_STICK_Y:-1' },
    20: { value: 'l', value2: 'RIGHT_STICK_X:+1' },
    21: { value: 'j', value2: 'RIGHT_STICK_X:-1' },
    22: { value: 'k', value2: 'RIGHT_STICK_Y:+1' },
    23: { value: 'i', value2: 'RIGHT_STICK_Y:-1' },
  },
  1: {}, 2: {}, 3: {},
};

// Tamanho e partes do .srm do mupen64plus_next (conferido no navegador).
export const SRM = { tam: 0x48800, eeprom: 0, eepromTam: 0x800, mempak: 0x800, sram: 0x20800, flash: 0x28800 };
export function srmVazio() {
  const s = new Uint8Array(SRM.tam).fill(0xff);
  s.fill(0, SRM.mempak, SRM.sram); // controller paks (desligados) zerados
  return s;
}

const CHAVE_CONTROLES = 'bm64coop-controles';
const CHAVE_VOLUME = 'bm64coop-volume';

// o: {
//   rom: Uint8Array (ROM do mod), nome: 'bm64coop' (nome do save),
//   srm(atual): chamado com o sistema de arquivos pronto, antes do jogo
//     ligar; devolve o Uint8Array que deve estar no save (ou null = manter),
//   pre(): true = roda o quadro; post(): depois de cada quadro,
//   entrada(indice, valor): entrada local já filtrada,
//   aoComecar(E), aoErro(msg)
// }
export function ligaEmulador(o) {
  const E = { Module: null, emu: null, gm: null, caminhoSrm: '/data/saves/Mupen64Plus-Next/' + o.nome + '.srm' };

  let runtime;
  Object.defineProperty(window, 'EJS_Runtime', {
    configurable: true,
    get() { return runtime; },
    set(f) {
      runtime = function (cfg) {
        // O netplay do próprio EmulatorJS também mexe nestes: ignorado.
        Object.defineProperty(cfg, 'preMainLoop', { get: () => o.pre, set() {} });
        Object.defineProperty(cfg, 'postMainLoop', { get: () => o.post, set() {} });
        return f(cfg);
      };
    },
  });

  let gmClasse;
  Object.defineProperty(window, 'EJS_GameManager', {
    configurable: true,
    get() { return gmClasse; },
    set(c) {
      const cfgOrig = c.prototype.getRetroArchCfg;
      c.prototype.getRetroArchCfg = function () {
        return cfgOrig.call(this) + 'audio_sync = false\nrewind_enable = false\n';
      };
      // Toda entrada local passa por aqui (teclado, controle e toque).
      c.prototype.simulateInput = function (_jogador, indice, valor) {
        if (indice >= 24 || indice < 0) return; // atalhos (estados, acelerar, voltar): desligados
        if (indice >= 16) valor = Math.max(0, Math.min(0x7fff, Math.trunc(Number(valor) || 0)));
        else valor = valor ? 1 : 0;
        o.entrada(indice, valor);
      };
      gmClasse = c;
    },
  });

  let emuInst;
  Object.defineProperty(window, 'EJS_emulator', {
    configurable: true,
    get() { return emuInst; },
    set(v) {
      emuInst = v;
      E.emu = v;
      // Ao fechar a página o EmulatorJS dispara "exit": reinicia o jogo e
      // desmonta /data/saves, e a sincronização automática do IDBFS então
      // apaga o save do IndexedDB. Aqui ninguém "sai" do emulador: bloqueado.
      const chamaOrig = v.callEvent.bind(v);
      v.callEvent = (ev, dados) => (ev === 'exit' ? 0 : chamaOrig(ev, dados));
      // Controles e volume ficam guardados por este site (o resto das opções
      // do EmulatorJS fica fixo para todo mundo rodar igual).
      v.saveSettings = function () {
        try {
          localStorage.setItem(CHAVE_CONTROLES, JSON.stringify(this.controls));
          localStorage.setItem(CHAVE_VOLUME, JSON.stringify({ volume: this.volume, muted: this.muted }));
        } catch (e) { /* sem localStorage */ }
      };
      v.on('saveDatabaseLoaded', (fs) => {
        try {
          try { fs.mkdir('/data/saves/Mupen64Plus-Next'); } catch (e) { /* já existe */ }
          let atual = null;
          try { atual = fs.readFile(E.caminhoSrm); } catch (e) { /* sem save */ }
          const novo = o.srm(atual);
          if (novo) fs.writeFile(E.caminhoSrm, novo);
        } catch (e) {
          o.aoErro('save: ' + (e && e.message || e));
        }
      });
      v.on('start', () => {
        E.gm = v.gameManager;
        E.Module = v.gameManager.Module;
        try {
          const c = JSON.parse(localStorage.getItem(CHAVE_CONTROLES) || 'null');
          if (c && c[0]) { v.controls = c; v.checkGamepadInputs(); }
          const vol = JSON.parse(localStorage.getItem(CHAVE_VOLUME) || 'null');
          if (vol) { v.setVolume(vol.volume); if (vol.muted) v.setVolume(0); }
        } catch (e) { /* ignora */ }
        o.aoComecar(E);
      });
    },
  });

  E.aplica = (porta, indice, valor) => E.gm.functions.simulateInput(porta, indice, valor);
  // Grava o save no arquivo (o EmulatorJS guarda no IndexedDB sozinho).
  E.salva = () => { try { E.gm.saveSaveFiles(); } catch (e) { /* ainda não começou */ } };
  E.leSrm = () => {
    E.salva();
    try { return E.gm.FS.readFile(E.caminhoSrm); } catch (e) { return null; }
  };

  // RDRAM dentro da memória do WebAssembly: o código do jogo em RDRAM 0x400
  // (cópia da ROM 0x1000, em palavras de 32 bits nativas) + osMemSize em
  // RDRAM 0x318 = 8 MB (Expansion Pak).
  E.ram = -1;
  E.achaRam = (dica) => {
    const alvo = new Uint32Array(16);
    const dv = new DataView(o.rom.buffer, o.rom.byteOffset);
    for (let k = 0; k < 16; k++) alvo[k] = dv.getUint32(0x1000 + 4 * k, false);
    const h = new Uint32Array(E.Module.HEAPU8.buffer);
    const confere = (i) => {
      for (let k = 0; k < 16; k++) if (h[i + k] !== alvo[k]) return false;
      return h[((i * 4 - 0x400) + 0x318) >> 2] === 0x00800000;
    };
    if (dica > 0 && (dica & 3) === 0 && dica + 0x800000 <= h.length * 4 && confere((dica + 0x400) >> 2)) { E.ram = dica; return dica; }
    for (let i = 0x100; i + 16 < h.length; i++) {
      if (h[i] !== alvo[0] || h[i + 1] !== alvo[1]) continue;
      let ok = true;
      for (let k = 2; k < 16; k++) if (h[i + k] !== alvo[k]) { ok = false; break; }
      if (!ok) continue;
      const base = i * 4 - 0x400;
      if (h[(base + 0x318) >> 2] === 0x00800000) { E.ram = base; return base; }
    }
    return -1;
  };
  // Hash FNV-1a de um pedaço da RDRAM (1 MB por vez, para não travar o quadro).
  E.hashRam = (pedaco, h) => {
    if (E.ram < 0) return h;
    const w = new Uint32Array(E.Module.HEAPU8.buffer, E.ram + pedaco * 0x100000, 0x40000);
    for (let k = 0; k < w.length; k++) h = Math.imul(h ^ w[k], 0x01000193);
    return h;
  };

  Object.assign(window, {
    EJS_player: o.alvo || '#jogo',
    EJS_core: 'n64',
    EJS_gameName: o.nome,
    EJS_gameUrl: new File([o.rom], o.nome + '.z64'),
    EJS_pathtodata: 'ejs/',
    EJS_startOnLoaded: true,
    EJS_disableLocalStorage: true,
    EJS_threads: false,
    EJS_language: 'pt-BR',
    EJS_defaultOptions: OPCOES_NUCLEO,
    EJS_defaultControls: CONTROLES_PADRAO,
    EJS_volume: 0.5,
    EJS_color: '#e8572a',
    EJS_Buttons: {
      playPause: false, restart: false, mute: true, settings: false, fullscreen: true,
      saveState: false, loadState: false, screenRecord: false, gamepad: true, cheat: false,
      volume: true, saveSavFiles: false, loadSavFiles: false, quickSave: false, quickLoad: false,
      screenshot: true, cacheManager: false, exitEmulation: false, netplay: false, diskButton: false,
    },
  });
  const s = document.createElement('script');
  s.src = 'ejs/loader.js';
  s.onerror = () => o.aoErro('não consegui carregar o emulador');
  document.body.appendChild(s);
  return E;
}
