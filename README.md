# Bomberman 64: The Second Attack, co-op no navegador

Um mod de fã do *Bomberman 64: The Second Attack* (N64) para jogar em até 4 pessoas pela internet, direto no navegador, sem instalar nada.

**Site:** abra a página deste repositório no GitHub Pages (link em *About*, ao lado).

## Como jogar

1. Cada jogador escolhe a **própria ROM americana original** do jogo (*Bomberman 64 - The Second Attack (USA)*, `.z64`, `.n64`, `.v64` ou `.zip`). A ROM fica guardada só no navegador de cada um e não é enviada para ninguém. O site não tem a ROM, só o patch do mod.
2. Uma pessoa clica em **Criar sala** e manda o código de 6 letras (ou o link) para os outros.
3. Os outros digitam o código e clicam em **Entrar**. O anfitrião clica em **Começar**.

O save do jogo fica no navegador do anfitrião. Dá para importar um `.eep` do RMG/Project64 e baixar o save de volta.

## Como funciona

- Emulação no navegador com o [EmulatorJS](https://github.com/EmulatorJS/EmulatorJS) e o núcleo [mupen64plus-next](https://github.com/libretro/mupen64plus-libretro-nx) em WebAssembly.
- O netplay é *lockstep*: cada navegador roda o jogo inteiro e só a entrada dos controles é trocada (uns 20 bytes por quadro). Com o mesmo save, as mesmas opções do núcleo e a mesma entrada no mesmo quadro, os jogos ficam idênticos. A cada 4 s a RAM de todos é comparada para avisar se algo dessincronizar.
- A conexão entre os jogadores é direta (WebRTC). Só o aperto de mão inicial passa por servidores MQTT públicos, criptografado (AES-GCM) com uma chave derivada do código da sala.
- Funciona melhor com Chrome ou Edge em todos os PCs.

## Licenças

- Código deste site (`index.html`, `js/`): GPL-3.0 (arquivo `LICENSE`).
- `ejs/`: EmulatorJS 4.2.3 sem modificações (GPL-3.0, `ejs/LICENSE-EmulatorJS.txt`) e o núcleo mupen64plus-next compilado pelo EmulatorJS (GPL-2.0, `ejs/LICENSE-mupen64plus-next.txt`). O código-fonte está nos repositórios acima.
- `mod/`: o patch IPS do mod (só as mudanças, sem a ROM).

Projeto de fã, sem ligação com a Hudson Soft, Konami ou Nintendo.
