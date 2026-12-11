# Banco de Voz IA

O banco de voz para clonar a sua voz direito — ferramenta da Comunidade Maestros da IA.

- Produção: https://bancodevoz.maestrosdaia.com
- Site estático (Netlify), sem backend próprio: login pelo gate compartilhado (n8n). A IA (opcional, só o plano de gravação) usa a chave OpenRouter do membro (BYOK) e recebe só números e respostas, nunca áudio.
- `voz-engine.js`: motor sem DOM (banda real pelo penhasco do codec, ruído e fala/ruído, estouros, LUFS BS.1770, eco do cômodo, entonação YIN, outra voz ao fundo, veredito, sonograma, mapa de limpeza, limitador, empacotador por plataforma, WAV e .zip). Testes: `node tests/banco-de-voz-ia/engine.test.cjs` no repositório do builder.
- `voz-worker.js`: análise, limpeza e MP3 fora da thread da página. `gravador-worklet.js`: captura PCM do microfone sem processamento do navegador.
- `vendor/lame.min.js`: LAME em JavaScript (lamejs 1.2.1, LGPL-3.0, sem modificações; licença em `vendor/LAME-LICENSE.txt`).
- Fontes OFL em `fonts/` (Sofia Sans Condensed, Public Sans, Azeret Mono).
