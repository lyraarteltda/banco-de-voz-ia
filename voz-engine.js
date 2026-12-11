/**
 * Banco de Voz IA — motor sem DOM (roda no navegador, num Web Worker e no Node para os testes).
 *
 * Recebe o áudio JÁ decodificado (mono, Float32, taxa fs) e devolve:
 *  - as medidas de uma amostra de treino de clone de voz: banda real (o penhasco que o codec
 *    deixa no espectro), ruído de fundo e relação fala/ruído, picos estourados, volume
 *    (BS.1770, LUFS integrado com portas), quanto é fala, pausas longas, eco do cômodo
 *    (estimativa cega do RT60), entonação (YIN, desvio e faixa em semitons) e trechos com
 *    outra voz ao fundo;
 *  - o veredito (apta / com ressalva / descartar) com o motivo e o conserto, em pt-BR;
 *  - o sonograma (matriz de cinza) para a tela;
 *  - o processamento do pacote (filtro de ronco, cortes com transição, pausas encurtadas,
 *    volume uniforme com limitador de pico) e o WAV 16 bits, em arquivos que respeitam o
 *    limite de cada plataforma, cortados nas pausas;
 *  - o .zip (STORE, sem compressão — áudio quase não comprime).
 * Nada aqui usa a rede. O áudio nunca sai do computador do membro.
 *
 * Caracteres especiais em texto gerado são montados com String.fromCharCode (COR-097).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(root);
  else root.VozEngine = factory(root);
})(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  var VERSAO = 2;
  var FS = 44100;                     // taxa de análise e do pacote (mono)
  var LIMITE_MIN_ARQUIVO = 15;        // minutos por arquivo de entrada (memória do navegador)
  var LIMITE_MB_ARQUIVO = 400;
  var CONFERIDO_EM = '2026-12-11';
  var ACENTOS = new RegExp('[' + String.fromCharCode(0x300) + '-' + String.fromCharCode(0x36f) + ']', 'g');

  // ───────────────────────── o que cada plataforma pede (documentação oficial, conferida em CONFERIDO_EM)
  var PLATAFORMAS = [
    {
      id: 'eleven-ivc', nome: 'ElevenLabs', modo: 'Clone instantâneo',
      minSeg: 60, alvoSeg: 120, capSeg: 180, arquivoSeg: 110, minArquivoSeg: 5, maxArquivos: null,
      resumo: 'Pelo menos 1 minuto. O ideal é de 1 a 2 minutos; passar de 3 minutos quase não melhora.',
      regras: ['Cada arquivo com pelo menos 5 segundos.', 'Volume entre -23 e -18 dB RMS, com pico até -3 dB.', 'Sem ruído, sem eco e uma voz só.'],
      fonte: 'https://elevenlabs.io/docs/eleven-creative/voices/voice-cloning/instant-voice-cloning'
    },
    {
      id: 'eleven-pvc', nome: 'ElevenLabs', modo: 'Clone profissional',
      minSeg: 1800, alvoSeg: 3600, capSeg: 10800, arquivoSeg: 600, minArquivoSeg: 5, maxArquivos: null,
      resumo: 'Mínimo de 30 minutos. O recomendado é 1 hora, chegando o mais perto possível de 3 horas.',
      regras: ['Um estilo de fala só, com o mesmo microfone na mesma posição.', 'Pausas longas e "éé" viram parte do clone.', 'Pede verificação por voz e plano Creator ou acima.'],
      fonte: 'https://elevenlabs.io/docs/eleven-creative/voices/voice-cloning/professional-voice-cloning'
    },
    {
      id: 'heygen-ic', nome: 'HeyGen', modo: 'Clone instantâneo de voz',
      minSeg: 30, alvoSeg: 60, capSeg: 90, arquivoSeg: 90, minArquivoSeg: 10, maxArquivos: 1,
      resumo: 'Cerca de 1 minuto de fala clara dá a melhor voz. Só os 3 primeiros minutos são usados.',
      regras: ['Um arquivo só.', 'Sala quieta e sem eco.', 'Amostra que soa lida vira clone que soa lido.'],
      fonte: 'https://developers.heygen.com/docs/voices/heygen-voice-instant-clone'
    },
    {
      id: 'heygen-pvc', nome: 'HeyGen', modo: 'Clone profissional de voz',
      minSeg: 1200, alvoSeg: 1800, capSeg: 7200, arquivoSeg: 600, minArquivoSeg: 10, maxArquivos: 30,
      resumo: 'Mínimo de 20 minutos. O ideal é de 30 minutos a 2 horas.',
      regras: ['Até 30 arquivos, 1,5 GB no total.', 'Fale com naturalidade e energia.', 'Distorção nos momentos mais altos vai para o clone.'],
      fonte: 'https://help.heygen.com/en/articles/17589678-how-to-create-a-great-professional-voice-clone-pvc'
    },
    {
      id: 'fish', nome: 'Fish Audio', modo: 'Clone de voz',
      minSeg: 10, alvoSeg: 90, capSeg: 120, arquivoSeg: 30, minArquivoSeg: 10, maxArquivos: 20,
      resumo: 'Pelo menos 10 segundos por trecho. Um ou dois minutos de fala clara melhoram a fidelidade.',
      regras: ['Pausas curtas entre as frases, de meio segundo.', 'Uma voz só, sem música e sem eco.', 'Até 20 arquivos.'],
      fonte: 'https://docs.fish.audio/features/voice-cloning'
    },
    {
      id: 'outra', nome: 'Outra plataforma', modo: 'Pacote genérico',
      minSeg: 60, alvoSeg: 180, capSeg: null, arquivoSeg: 110, minArquivoSeg: 5, maxArquivos: null,
      resumo: 'Arquivos WAV de até 10 MB cada, sem limite de tempo total.',
      regras: ['Confira na plataforma o tempo mínimo e o limite por arquivo.'],
      fonte: null
    }
  ];
  function plataforma(id) { for (var i = 0; i < PLATAFORMAS.length; i++) if (PLATAFORMAS[i].id === id) return PLATAFORMAS[i]; return PLATAFORMAS[0]; }

  // ───────────────────────── utilidades
  function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
  function db(x) { return 20 * Math.log10(Math.max(x, 1e-12)); }
  function dbPot(p) { return 10 * Math.log10(Math.max(p, 1e-24)); }
  function percentil(arr, p) {
    if (!arr || !arr.length) return NaN;
    var a = Float64Array.from(arr).sort();
    var i = clamp((a.length - 1) * p, 0, a.length - 1), lo = Math.floor(i), hi = Math.ceil(i);
    return lo === hi ? a[lo] : a[lo] + (a[hi] - a[lo]) * (i - lo);
  }
  function mediana(arr) { return percentil(arr, 0.5); }
  function arred(x, n) { var m = Math.pow(10, n || 0); return Math.round(x * m) / m; }
  function fmtTempo(seg) {
    seg = Math.max(0, Math.round(seg));
    var h = Math.floor(seg / 3600), m = Math.floor((seg % 3600) / 60), s = seg % 60;
    var mm = (h ? String(m).padStart(2, '0') : String(m)), ss = String(s).padStart(2, '0');
    return (h ? h + ':' : '') + mm + ':' + ss;
  }
  function fmtNum(x, casas) { return Number(x).toFixed(casas == null ? 1 : casas).replace('.', ','); }
  function escapeHTML(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
  function slug(s, n) {
    var t = String(s || '').normalize('NFD').replace(ACENTOS, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    return (t || 'voz').slice(0, n || 40).replace(/-+$/g, '');
  }

  /** Mistura canais em mono (média). Um canal só: devolve o próprio array. */
  function mixMono(canais) {
    if (!canais || !canais.length) return new Float32Array(0);
    if (canais.length === 1) return canais[0];
    var n = canais[0].length, out = new Float32Array(n), k = canais.length;
    for (var c = 0; c < k; c++) { var ch = canais[c]; for (var i = 0; i < n; i++) out[i] += ch[i]; }
    for (var j = 0; j < n; j++) out[j] /= k;
    return out;
  }

  // ───────────────────────── biquads (RBJ Audio EQ Cookbook)
  function biquad(tipo, fs, f0, Q) {
    var w0 = 2 * Math.PI * f0 / fs, cw = Math.cos(w0), sw = Math.sin(w0), alpha = sw / (2 * Q), b0, b1, b2, a0, a1, a2;
    if (tipo === 'passa-baixa') { b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = (1 - cw) / 2; }
    else if (tipo === 'passa-alta') { b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = (1 + cw) / 2; }
    else throw new Error('biquad: tipo desconhecido ' + tipo);
    a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha;
    return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
  }
  /** Filtros em série (forma direta II transposta). Devolve um array novo, a não ser que emLugar. */
  function filtra(x, coefs, emLugar) {
    var out = emLugar ? x : new Float32Array(x.length), lista = Array.isArray(coefs) ? coefs : [coefs], fonte = x;
    for (var k = 0; k < lista.length; k++) {
      var c = lista[k], z1 = 0, z2 = 0;
      for (var i = 0; i < fonte.length; i++) {
        var v = fonte[i], y = c.b0 * v + z1;
        z1 = c.b1 * v - c.a1 * y + z2; z2 = c.b2 * v - c.a2 * y;
        out[i] = y;
      }
      fonte = out;
    }
    return out;
  }
  /** Butterworth de ordem 2n (n biquads). */
  function butter(tipo, fs, fc, ordem) {
    var n = Math.max(1, Math.round((ordem || 2) / 2)), lista = [];
    for (var k = 0; k < n; k++) lista.push(biquad(tipo, fs, fc, 1 / (2 * Math.cos(Math.PI * (2 * k + 1) / (4 * n)))));
    return lista;
  }

  // ───────────────────────── volume: ITU-R BS.1770 (ponderação K, portas absoluta e relativa)
  /** Os mesmos dois filtros da libebur128: exatos a 48 kHz e corretos em qualquer taxa. */
  function coefsK(fs) {
    var f0 = 1681.974450955533, G = 3.999843853973347, Q = 0.7071752369554196;
    var K = Math.tan(Math.PI * f0 / fs), Vh = Math.pow(10, G / 20), Vb = Math.pow(Vh, 0.4996667741545416), a0 = 1 + K / Q + K * K;
    var prateleira = { b0: (Vh + Vb * K / Q + K * K) / a0, b1: 2 * (K * K - Vh) / a0, b2: (Vh - Vb * K / Q + K * K) / a0, a1: 2 * (K * K - 1) / a0, a2: (1 - K / Q + K * K) / a0 };
    f0 = 38.13547087602444; Q = 0.5003270373238773; K = Math.tan(Math.PI * f0 / fs);
    var d = 1 + K / Q + K * K;
    return [prateleira, { b0: 1, b1: -2, b2: 1, a1: 2 * (K * K - 1) / d, a2: (1 - K / Q + K * K) / d }];
  }
  /** LUFS integrado (mono) sem guardar o sinal filtrado: blocos de 400 ms com passo de 100 ms. */
  function lufs(x, fs) {
    var cs = coefsK(fs), sub = Math.max(1, Math.round(fs * 0.1)), nSub = Math.floor(x.length / sub);
    if (nSub < 4) return { integrado: -Infinity, blocos: 0 };
    var energia = new Float64Array(nSub), z = cs.map(function () { return [0, 0]; });
    for (var s = 0; s < nSub; s++) {
      var soma = 0, base = s * sub;
      for (var i = 0; i < sub; i++) {
        var v = x[base + i];
        for (var k = 0; k < cs.length; k++) {
          var c = cs[k], zz = z[k], y = c.b0 * v + zz[0];
          zz[0] = c.b1 * v - c.a1 * y + zz[1]; zz[1] = c.b2 * v - c.a2 * y; v = y;
        }
        soma += v * v;
      }
      energia[s] = soma / sub;
    }
    var blocos = [];
    for (var b = 0; b + 4 <= nSub; b++) blocos.push((energia[b] + energia[b + 1] + energia[b + 2] + energia[b + 3]) / 4);
    function L(e) { return -0.691 + dbPot(e); }
    function media(lista) { return lista.reduce(function (a, e) { return a + e; }, 0) / lista.length; }
    var acima = blocos.filter(function (e) { return L(e) > -70; });
    if (!acima.length) return { integrado: -Infinity, blocos: blocos.length };
    var rel = L(media(acima)) - 10, finais = acima.filter(function (e) { return L(e) > rel; });
    return { integrado: L(media(finais.length ? finais : acima)), blocos: blocos.length };
  }

  // ───────────────────────── FFT (raiz 2) e espectro de potência
  var JANELAS = {};
  function hann(n) {
    if (JANELAS[n]) return JANELAS[n];
    var w = new Float32Array(n);
    for (var i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (n - 1));
    return (JANELAS[n] = w);
  }
  function fftInPlace(re, im) {
    var n = re.length, j = 0, i, k;
    for (i = 1; i < n; i++) {
      var bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) { var tr = re[i]; re[i] = re[j]; re[j] = tr; var ti = im[i]; im[i] = im[j]; im[j] = ti; }
    }
    for (var len = 2; len <= n; len <<= 1) {
      var ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
      for (i = 0; i < n; i += len) {
        var cr = 1, ci = 0;
        for (k = 0; k < len / 2; k++) {
          var a = i + k, b = a + len / 2, xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
          re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
          var ncr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = ncr;
        }
      }
    }
  }
  /** Potência (|X|²) de n/2+1 raias do trecho x[ini..ini+n) com janela de Hann. */
  function espectroPot(x, ini, n, re, im) {
    var w = hann(n);
    re = re || new Float64Array(n); im = im || new Float64Array(n);
    for (var i = 0; i < n; i++) { var v = x[ini + i]; re[i] = (v === undefined ? 0 : v) * w[i]; im[i] = 0; }
    fftInPlace(re, im);
    var p = new Float64Array(n / 2 + 1);
    for (var k = 0; k <= n / 2; k++) p[k] = re[k] * re[k] + im[k] * im[k];
    return p;
  }

  // ───────────────────────── quadros de energia e detecção de fala
  /** RMS (dBFS) em janelas de 20 ms com passo de 10 ms. */
  function quadros(x, fs) {
    var hop = Math.max(1, Math.round(fs * 0.01)), win = hop * 2, n = Math.max(0, Math.floor((x.length - win) / hop) + 1), rms = new Float32Array(n);
    for (var f = 0; f < n; f++) {
      var s = 0, base = f * hop;
      for (var i = 0; i < win; i++) { var v = x[base + i]; s += v * v; }
      rms[f] = db(Math.sqrt(s / win));
    }
    return { rmsDb: rms, hop: hop, win: win, n: n, seg: hop / fs };
  }
  /** Marca quadros de fala (limiar acima do ruído), fecha buracos curtos e tira ilhas curtas. */
  function marcaFala(q, ruidoDb) {
    var lim = Math.max(ruidoDb + 12, -62), n = q.n, m = new Uint8Array(n);
    for (var i = 0; i < n; i++) m[i] = q.rmsDb[i] > lim ? 1 : 0;
    var buraco = Math.round(0.25 / q.seg), ilha = Math.round(0.12 / q.seg), i0 = -1;
    for (var j = 0; j <= n; j++) {             // fecha pausas menores que 250 ms
      if (j < n && m[j] === 0) { if (i0 < 0) i0 = j; continue; }
      if (i0 > 0 && j < n && j - i0 < buraco) for (var a = i0; a < j; a++) m[a] = 1;
      i0 = -1;
    }
    i0 = -1;
    for (var t = 0; t <= n; t++) {             // tira estalos menores que 120 ms
      if (t < n && m[t] === 1) { if (i0 < 0) i0 = t; continue; }
      if (i0 >= 0 && t - i0 < ilha) for (var b = i0; b < t; b++) m[b] = 0;
      i0 = -1;
    }
    return m;
  }
  function segmentos(mask, segPorQuadro, valor) {
    var out = [], i0 = -1, v = valor == null ? 1 : valor;
    for (var i = 0; i <= mask.length; i++) {
      if (i < mask.length && mask[i] === v) { if (i0 < 0) i0 = i; continue; }
      if (i0 >= 0) { out.push([i0 * segPorQuadro, i * segPorQuadro]); i0 = -1; }
    }
    return out;
  }

  // ───────────────────────── picos estourados (clipagem)
  /** Corridas de 3+ amostras no teto; corridas a menos de 50 ms uma da outra viram um evento só. */
  function clipagens(x, fs) {
    var eventos = [], amostras = 0, corrida = 0, ultimo = -1, junta = Math.round(fs * 0.05);
    for (var i = 0; i < x.length; i++) {
      var a = x[i] < 0 ? -x[i] : x[i];
      if (a >= 0.9995) {
        corrida++; amostras++;
        if (corrida === 3) {
          var ini = i - 2;
          if (ultimo >= 0 && ini - ultimo < junta) eventos[eventos.length - 1][1] = i / fs;
          else eventos.push([ini / fs, i / fs]);
          ultimo = i;
        } else if (corrida > 3) { eventos[eventos.length - 1][1] = i / fs; ultimo = i; }
      } else corrida = 0;
    }
    var seg = eventos.reduce(function (s, e) { return s + Math.max(0.001, e[1] - e[0]); }, 0);
    return { eventos: eventos, amostras: amostras, seg: seg };
  }

  // ───────────────────────── banda real (o penhasco do codec)
  /**
   * Média de potência dos quadros de fala em faixas de 100 Hz. De 2,5 kHz para cima procura um
   * PENHASCO: o nível cai 6 dB abaixo do ombro (a faixa de 300 Hz a 1 kHz logo abaixo), chega a
   * 30 dB abaixo em pouco espaço (1,5 kHz ou 20% da frequência) e não volta mais. É assim que um
   * codec (WhatsApp, ligação, MP3) corta o som; a voz natural só vai caindo aos poucos. Sem
   * penhasco abaixo de 85% do Nyquist = banda cheia.
   */
  function banda(x, fs, falaSeg) {
    var N = 2048, nyq = fs / 2, raias = N / 2 + 1, soma = new Float64Array(raias), usados = 0, inicios = [];
    (falaSeg || []).forEach(function (s) { for (var t = s[0]; t + N / fs <= s[1]; t += N / fs) inicios.push(Math.floor(t * fs)); });
    if (!inicios.length) for (var t2 = 0; t2 + N <= x.length; t2 += N) inicios.push(t2);
    var passo = Math.max(1, Math.floor(inicios.length / 400)), re = new Float64Array(N), im = new Float64Array(N);
    for (var i = 0; i < inicios.length; i += passo) {
      var p = espectroPot(x, inicios[i], N, re, im);
      for (var k = 0; k < raias; k++) soma[k] += p[k];
      usados++;
    }
    var cheia = Math.floor(nyq / 100) / 10;
    if (!usados) return { khz: cheia, corte: false, perfil: [] };
    var hz = fs / N, larg = 100, nB = Math.floor(nyq / larg), perfil = new Float64Array(nB), pot = new Float64Array(nB);
    for (var b = 0; b < nB; b++) {
      var k0 = Math.floor(b * larg / hz), k1 = Math.max(k0 + 1, Math.floor((b + 1) * larg / hz)), s = 0;
      for (var kk = k0; kk < k1 && kk < raias; kk++) s += soma[kk];
      pot[b] = s / ((k1 - k0) * usados); perfil[b] = dbPot(pot[b]);
    }
    var corte = -1;
    for (var c = 25; c < nB - 2 && c * larg < 0.85 * nyq; c++) {
      var e = 0; for (var o = c - 10; o <= c - 3; o++) e += pot[o];
      var ombro = dbPot(e / 8);
      if (!(perfil[c] < ombro - 6 && perfil[c - 1] >= ombro - 6)) continue;
      var jan = Math.max(15, Math.round(0.2 * c)), fimJ = Math.min(nB - 1, c + jan), minimo = Infinity, volta = -Infinity;
      for (var u = c; u <= fimJ; u++) if (perfil[u] < minimo) minimo = perfil[u];
      if (minimo > ombro - 30) continue;
      for (var w = fimJ + 1; w < nB - 1; w++) if (perfil[w] > volta) volta = perfil[w];
      if (volta > ombro - 20) continue;
      corte = c; break;
    }
    return {
      khz: corte >= 0 ? arred(corte * larg / 1000, 1) : cheia, corte: corte >= 0,
      perfil: Array.prototype.map.call(perfil, function (v) { return arred(Math.max(v, -160), 1); })
    };
  }

  // ───────────────────────── eco do cômodo (estimativa cega do RT60)
  /**
   * No fim de cada trecho de fala seguido de pausa, mede quão rápido a energia cai (dB/s) entre
   * 10 dB abaixo do último pico e o ponto mais baixo útil (40 dB abaixo do pico ou 6 dB acima do
   * ruído). Sala seca: a fala some em menos de 0,3 s. Cômodo vazio ou banheiro: a cauda arrasta.
   * Devolve a mediana em segundos, ou null sem finais suficientes.
   */
  function reverberacao(q, mask, ruidoDb) {
    var est = [], n = q.n, r = q.rmsDb;
    for (var e = 1; e < n; e++) {
      if (!(mask[e - 1] === 1 && mask[e] === 0)) continue;
      var livre = 0; while (e + livre < n && mask[e + livre] === 0 && livre < 30) livre++;
      if (livre < 25) continue;
      var p = e - 1;
      for (var k = Math.max(0, e - 30); k < e; k++) if (r[k] > r[p]) p = k;
      var topo = r[p];
      if (topo - ruidoDb < 30) continue;
      var alto = topo - 10, baixo = Math.max(ruidoDb + 6, topo - 40), t1 = -1, t2 = -1;
      for (var j = p; j < Math.min(n, e + 28); j++) {
        if (t1 < 0 && r[j] <= alto) t1 = j;
        if (t1 >= 0 && r[j] <= baixo) { t2 = j; break; }
      }
      if (t1 < 0 || t2 < 0) continue;
      if (t2 - t1 < 2) { est.push(60 * Math.max(1, t2 - t1) * q.seg / Math.max(1, r[t1] - r[t2])); continue; }
      var sx = 0, sy = 0, sxx = 0, sxy = 0, m = t2 - t1 + 1;
      for (var u = t1; u <= t2; u++) { var tx = (u - t1) * q.seg; sx += tx; sy += r[u]; sxx += tx * tx; sxy += tx * r[u]; }
      var incl = (m * sxy - sx * sy) / (m * sxx - sx * sx);
      if (incl < 0) est.push(-60 / incl);
    }
    if (est.length < 3) return { rt60: null, finais: est.length };
    return { rt60: arred(mediana(est), 2), finais: est.length };
  }

  // ───────────────────────── entonação (YIN)
  /** Passa-baixa (Butterworth ordem 8) e fica com 1 de cada `fator` amostras, sem copiar o sinal inteiro. */
  function decima(x, fs, fator) {
    var cs = butter('passa-baixa', fs, (fs / fator) * 0.42, 8), z = cs.map(function () { return [0, 0]; });
    var n = Math.floor(x.length / fator), out = new Float32Array(n);
    for (var i = 0, o = 0; i < x.length && o < n; i++) {
      var v = x[i];
      for (var k = 0; k < cs.length; k++) {
        var c = cs[k], zz = z[k], y = c.b0 * v + zz[0];
        zz[0] = c.b1 * v - c.a1 * y + zz[1]; zz[1] = c.b2 * v - c.a2 * y; v = y;
      }
      if (i % fator === 0) out[o++] = v;
    }
    return out;
  }
  /** F0 por YIN num quadro (0 = não vozeado). */
  function yinQuadro(x, ini, W, fs, fmin, fmax, d) {
    var tauMin = Math.max(2, Math.floor(fs / fmax)), tauMax = Math.min(W - 1, Math.ceil(fs / fmin));
    d = d || new Float64Array(tauMax + 2);
    var energia = 0;
    for (var e = 0; e < W; e++) { var ve = x[ini + e]; energia += ve * ve; }
    if (energia / W < 1e-7) return 0;
    for (var tau = 1; tau <= tauMax; tau++) {
      var s = 0;
      for (var j = 0; j < W - tau; j++) { var dif = x[ini + j] - x[ini + j + tau]; s += dif * dif; }
      d[tau] = s;
    }
    var acum = 0, melhor = -1;
    d[0] = 1;
    for (var t = 1; t <= tauMax; t++) { acum += d[t]; d[t] = acum > 0 ? d[t] * t / acum : 1; }
    for (var t2 = tauMin; t2 <= tauMax; t2++) {
      if (d[t2] < 0.15) { while (t2 + 1 <= tauMax && d[t2 + 1] < d[t2]) t2++; melhor = t2; break; }
    }
    if (melhor < 0) return 0;
    var a = d[melhor - 1], b = d[melhor], c = d[melhor + 1] == null ? b : d[melhor + 1];
    var den = a + c - 2 * b, desl = den !== 0 ? (a - c) / (2 * den) : 0;
    return fs / (melhor + clamp(desl, -1, 1));
  }
  function semitons(f, ref) { return 12 * Math.log2(f / ref); }
  /**
   * Entonação sobre no máximo ~60 s de quadros de fala, espalhados pelo arquivo.
   * Devolve a mediana de F0, o desvio robusto (1,4826 × MAD) e a faixa p10–p90 em semitons,
   * e a F0 de cada trecho vozeado (para achar voz diferente ao fundo).
   */
  function entonacao(x, fs, falaSeg, q) {
    var fator = Math.max(1, Math.round(fs / 16000)), xd = fator > 1 ? decima(x, fs, fator) : x, fsd = fs / fator;
    var W = Math.round(fsd * 0.03), hop = Math.round(fsd * 0.01);
    var totalFala = falaSeg.reduce(function (a, s) { return a + (s[1] - s[0]); }, 0);
    var passo = Math.max(1, Math.round(totalFala / 60)), d = new Float64Array(Math.ceil(fsd / 60) + 4), f0s = [], trechos = [];
    falaSeg.forEach(function (s) {
      var vals = [], a = Math.floor(s[0] * fsd), b = Math.floor(s[1] * fsd) - W - 1, cont = 0;
      for (var i = a; i < b; i += hop) {
        if ((cont++ % passo) !== 0) continue;
        var f = yinQuadro(xd, i, W, fsd, 60, 500, d);
        if (f > 0) { f0s.push(f); vals.push(f); }
      }
      if (vals.length >= 6) {
        var qa = Math.floor(s[0] / q.seg), qb = Math.min(q.n, Math.ceil(s[1] / q.seg)), arr = [];
        for (var k = qa; k < qb; k++) arr.push(q.rmsDb[k]);
        trechos.push({ ini: s[0], fim: s[1], f0: mediana(vals), nivelDb: mediana(arr) });
      }
    });
    if (f0s.length < 20) return { f0: 0, desvioSt: 0, faixaSt: 0, classe: 'indefinida', vozeados: f0s.length, trechos: trechos };
    var med = mediana(f0s), st = f0s.map(function (f) { return semitons(f, med); });
    var desvio = 1.4826 * mediana(st.map(function (v) { return Math.abs(v); })), faixa = percentil(st, 0.9) - percentil(st, 0.1);
    var classe = desvio < 1.6 ? 'plana' : desvio < 2.8 ? 'moderada' : 'viva';
    return { f0: arred(med, 0), desvioSt: arred(desvio, 2), faixaSt: arred(faixa, 1), classe: classe, vozeados: f0s.length, trechos: trechos };
  }

  // ───────────────────────── análise completa de uma amostra
  /** x: Float32Array mono em [-1, 1]; fs: taxa. onProgresso(f) opcional, f em 0..1. */
  function analisa(x, fs, onProgresso) {
    var prog = onProgresso || function () {};
    var n = x.length, dur = n / fs, pico = 0;
    for (var i = 0; i < n; i++) { var a = x[i] < 0 ? -x[i] : x[i]; if (a > pico) pico = a; }
    prog(0.05);
    var q = quadros(x, fs), validos = [];
    for (var f = 0; f < q.n; f++) if (q.rmsDb[f] > -100) validos.push(q.rmsDb[f]);
    var ruido = validos.length ? percentil(validos, 0.05) : -120;
    // Silêncio digital nas pausas (porta de ruído do gravador, áudio editado): o ruído de verdade é zero.
    // Sem isto, o "ruído" vinha das bordas das sílabas e a amostra ganhava um falso «Ruído de fundo».
    // Pouco silêncio digital (só o enchimento do começo ou do fim) continua fora da conta.
    if (q.n - validos.length >= 0.2 * q.n) ruido = Math.min(ruido, -100);
    var mask = marcaFala(q, ruido);
    var falaSeg = segmentos(mask, q.seg, 1).map(function (s) { return [arred(s[0], 3), arred(Math.min(dur, s[1] + q.win / fs - q.seg), 3)]; });
    var falaQ = [];
    for (var g = 0; g < q.n; g++) if (mask[g]) falaQ.push(q.rmsDb[g]);
    var falaDb = falaQ.length ? mediana(falaQ) : -120, rmsFala = -120;
    if (falaQ.length) { var se = 0; falaQ.forEach(function (v) { se += Math.pow(10, v / 10); }); rmsFala = dbPot(se / falaQ.length); }
    var falaTotal = falaSeg.reduce(function (acc, s) { return acc + (s[1] - s[0]); }, 0);
    var eco = reverberacao(q, mask, ruido);
    prog(0.2);
    var vol = lufs(x, fs);
    prog(0.35);
    var clip = clipagens(x, fs), bd = banda(x, fs, falaSeg);
    prog(0.55);
    var ent = entonacao(x, fs, falaSeg, q);
    prog(0.9);
    var pausas = [];
    for (var p = 1; p < falaSeg.length; p++) if (falaSeg[p][0] - falaSeg[p - 1][1] > 1.2) pausas.push([falaSeg[p - 1][1], falaSeg[p][0]]);
    // voz diferente ao fundo: trecho vozeado ≥ 0,6 s, F0 ≥ 6 semitons longe da mediana e ≥ 8 dB mais baixo
    var fundo = [];
    if (ent.f0) ent.trechos.forEach(function (t) {
      var dev = Math.abs(semitons(t.f0, ent.f0));
      if (t.fim - t.ini >= 0.6 && dev >= 6 && t.nivelDb <= falaDb - 8) fundo.push([arred(t.ini, 2), arred(t.fim, 2), arred(dev, 1)]);
    });
    var cortes = juntaCortes(clip.eventos.map(function (e) { return [Math.max(0, e[0] - 0.08), Math.min(dur, e[1] + 0.08), 'estouro']; }))
      .concat(fundo.map(function (fz) { return [fz[0], fz[1], 'fundo']; }));
    var an = {
      versao: VERSAO, fs: fs, n: n, duracao: arred(dur, 2), picoDb: arred(db(pico), 1),
      ruidoDb: arred(ruido, 1), falaDb: arred(falaDb, 1), rmsFalaDb: arred(rmsFala, 1), snrDb: arred(falaDb - ruido, 1),
      lufs: isFinite(vol.integrado) ? arred(vol.integrado, 1) : null,
      falaSeg: falaSeg, falaPct: arred(100 * falaTotal / Math.max(dur, 0.001), 0), falaSegundos: arred(falaTotal, 1),
      clipEventos: clip.eventos.map(function (e) { return [arred(e[0], 3), arred(e[1], 3)]; }), clipAmostras: clip.amostras,
      clipSeg: arred(clip.seg, 3), clipPorMin: arred(clip.eventos.length / Math.max(dur / 60, 1 / 60), 2),
      bandaKhz: bd.khz, corteBanda: bd.corte, perfil: bd.perfil,
      eco: eco.rt60, ecoFinais: eco.finais,
      entonacao: { f0: ent.f0, desvioSt: ent.desvioSt, faixaSt: ent.faixaSt, classe: ent.classe, vozeados: ent.vozeados },
      vozFundo: fundo, pausasLongas: pausas.map(function (pz) { return [arred(pz[0], 2), arred(pz[1], 2)]; }),
      cortes: cortes.sort(function (a2, b2) { return a2[0] - b2[0]; })
    };
    an.limpaSeg = arred(mapaProcessamento(an, n, fs).total / fs, 1);
    prog(1);
    return an;
  }
  function juntaCortes(lista) {
    lista.sort(function (a, b) { return a[0] - b[0]; });
    var out = [];
    lista.forEach(function (c) {
      var u = out[out.length - 1];
      if (u && u[2] === c[2] && c[0] <= u[1] + 0.05) u[1] = Math.max(u[1], c[1]);
      else out.push([c[0], c[1], c[2]]);
    });
    return out.map(function (c) { return [arred(c[0], 3), arred(c[1], 3), c[2]]; });
  }

  // ───────────────────────── veredito (apta / com ressalva / descartar)
  var LIMITES = {
    bandaDescarta: 5, bandaRessalva: 14,
    snrDescarta: 15, snrRessalva: 25,
    clipEventosDescarta: 4, clipPorMinDescarta: 6, clipFracaoDescarta: 0.02,
    ecoRessalva: 0.6,
    falaMinSeg: 2, duracaoCurta: 10,
    lufsBaixo: -38, falaPctBaixa: 45
  };
  function veredito(an) {
    var m = [], pior = 0, L = LIMITES;
    function add(nivel, tipo, titulo, texto, conserto) { m.push({ nivel: nivel, tipo: tipo, titulo: titulo, texto: texto, conserto: conserto }); if (nivel > pior) pior = nivel; }
    if (an.falaSegundos < L.falaMinSeg) add(2, 'sem-fala', 'Quase não tem fala', 'Achamos só ' + fmtNum(an.falaSegundos, 1) + ' s de fala neste arquivo.', 'Use um arquivo em que você fale por mais tempo.');
    if (an.corteBanda && an.bandaKhz < L.bandaDescarta) add(2, 'banda', 'Som de telefone', 'O som acaba em ' + fmtNum(an.bandaKhz, 1) + ' kHz, qualidade de ligação. O clone aprenderia uma voz abafada.', 'Descarte. Grave de novo no celular ou no computador, sem passar por ligação.');
    else if (an.corteBanda && an.bandaKhz < L.bandaRessalva) add(1, 'banda', 'Som abafado pela compressão', 'O som acaba em ' + fmtNum(an.bandaKhz, 1) + ' kHz. É o corte de compressão, típico de áudio de WhatsApp (12 kHz, às vezes 8 kHz). O clone perde o brilho do "s", do "f" e da respiração.', 'Se puder, troque por uma gravação nova (aba Gravar) ou pelo arquivo original do celular, antes de passar pelo WhatsApp.');
    if (an.snrDb < L.snrDescarta) add(2, 'ruido', 'Ruído alto', 'A fala fica só ' + fmtNum(an.snrDb, 0) + ' dB acima do ruído do ambiente. O clone aprende o ruído junto.', 'Descarte. Grave num cômodo fechado, sem ventilador, ar-condicionado ou TV ligados.');
    else if (an.snrDb < L.snrRessalva) add(1, 'ruido', 'Ruído de fundo', 'A fala fica ' + fmtNum(an.snrDb, 0) + ' dB acima do ruído. O bom é 25 dB ou mais.', 'Use se faltar material. Nas próximas, fale a um palmo do microfone e desligue o que faz barulho.');
    var fracaoClip = an.clipSeg / Math.max(an.falaSegundos, 1), nClip = an.clipEventos.length;
    if ((nClip >= L.clipEventosDescarta && an.clipPorMin > L.clipPorMinDescarta) || fracaoClip > L.clipFracaoDescarta) add(2, 'estouro', 'Som estourado', nClip + (nClip === 1 ? ' trecho estourado' : ' trechos estourados') + ': o volume passou do máximo e a voz distorce.', 'Descarte. Grave de novo com o microfone mais longe ou o ganho mais baixo.');
    else if (nClip) add(1, 'estouro', 'Estouro pontual', nClip + (nClip === 1 ? ' instante estourado.' : ' instantes estourados.'), 'O pacote corta esses instantes sozinho. Nas próximas, fale um pouco mais longe do microfone.');
    if (an.eco != null && an.eco > L.ecoRessalva) add(1, 'eco', 'Eco do cômodo', 'O som demora uns ' + fmtNum(an.eco, 1) + ' s para sumir depois que você para de falar. É eco de parede, e o clone aprende o eco junto.', 'Grave num cômodo com cortina, cama, sofá ou roupas no armário. Banheiro e sala vazia são os piores.');
    if (an.vozFundo && an.vozFundo.length) {
      var seg = an.vozFundo.reduce(function (a, v) { return a + (v[1] - v[0]); }, 0);
      add(1, 'fundo', 'Outra voz ao fundo?', 'Em ' + an.vozFundo.length + (an.vozFundo.length === 1 ? ' trecho' : ' trechos') + ' (' + fmtNum(seg, 1) + ' s) aparece uma voz mais baixa e de tom bem diferente do seu. Pode ser outra pessoa, TV ou rádio.', 'Ouça os trechos marcados. O pacote corta esses trechos; se for você mesmo, desligue o corte.');
    }
    if (an.entonacao && an.entonacao.classe === 'plana') add(1, 'entonacao', 'Fala plana', 'O seu tom quase não varia aqui (desvio de ' + fmtNum(an.entonacao.desvioSt, 1) + ' semitom). Costuma ser leitura, e o clone herda a fala sem emoção.', 'Grave falando de improviso, sobre algo que você domina, como se explicasse a um amigo. Não leia.');
    if (an.falaPct < L.falaPctBaixa && an.falaSegundos >= L.falaMinSeg) add(0, 'silencio', 'Muito silêncio', 'Só ' + an.falaPct + '% do arquivo é fala.', 'O pacote tira os silêncios longos. Nada a fazer aqui.');
    if (an.lufs != null && an.lufs < L.lufsBaixo) add(1, 'baixo', 'Volume muito baixo', 'O volume médio é ' + fmtNum(an.lufs, 0) + ' LUFS. Subir tanto o volume sobe o ruído junto.', 'Nas próximas, fale mais perto do microfone.');
    if (an.duracao < L.duracaoCurta && pior < 2) add(0, 'curta', 'Amostra curta', 'Tem ' + fmtNum(an.duracao, 0) + ' s.', 'Serve, mas amostras de 30 s a 3 min rendem mais.');
    var nivel = pior >= 2 ? 'descartar' : pior >= 1 ? 'ressalva' : 'apta';
    return { nivel: nivel, motivos: m.sort(function (a, b) { return b.nivel - a.nivel; }) };
  }
  var NIVEIS = {
    apta: { rotulo: 'Apta', longo: 'Apta para o clone', ordem: 0 },
    ressalva: { rotulo: 'Com ressalva', longo: 'Serve, com ressalva', ordem: 1 },
    descartar: { rotulo: 'Descartar', longo: 'Melhor não usar', ordem: 2 }
  };

  // ───────────────────────── sonograma (cinza 0..255, linha 0 = frequência mais alta)
  function sonograma(x, fs, cols, rows, fMax) {
    cols = cols || 720; rows = rows || 160; fMax = Math.min(fMax || fs / 2, fs / 2);
    var N = 1024, raias = N / 2 + 1, hz = fs / N, out = new Uint8Array(cols * rows);
    if (x.length < N) return { cols: cols, rows: rows, fMax: fMax, data: out };
    var re = new Float64Array(N), im = new Float64Array(N), colDb = new Float32Array(cols * rows), amostra = [];
    var span = x.length / cols, reps = clamp(Math.floor(span / N), 1, 4);
    for (var c = 0; c < cols; c++) {
      var acc = new Float64Array(raias);
      for (var rep = 0; rep < reps; rep++) {
        var ini = clamp(Math.floor(c * span + (rep + 0.5) * span / reps - N / 2), 0, x.length - N);
        var p = espectroPot(x, ini, N, re, im);
        for (var k = 0; k < raias; k++) acc[k] += p[k];
      }
      for (var r = 0; r < rows; r++) {
        var f0 = (rows - 1 - r) * fMax / rows, f1 = (rows - r) * fMax / rows;
        var k0 = Math.floor(f0 / hz), k1 = Math.max(k0 + 1, Math.ceil(f1 / hz)), mx = 0;
        for (var kk = k0; kk < k1 && kk < raias; kk++) if (acc[kk] > mx) mx = acc[kk];
        var v = dbPot(mx / reps + 1e-20);
        colDb[c * rows + r] = v;
        if ((c + r) % 7 === 0) amostra.push(v);
      }
    }
    var topo = percentil(amostra, 0.995), base = topo - 78;
    for (var c2 = 0; c2 < cols; c2++) for (var r2 = 0; r2 < rows; r2++) {
      out[r2 * cols + c2] = Math.round(255 * clamp((colDb[c2 * rows + r2] - base) / (topo - base), 0, 1));
    }
    return { cols: cols, rows: rows, fMax: fMax, data: out };
  }

  // ───────────────────────── processamento do pacote
  function opcoes(op) {
    return Object.assign({ cortarEstouro: true, cortarFundo: true, pausas: true, volume: true, ronco: true, alvoRmsDb: -20, tetoPicoDb: -4, maxLimiteDb: 6, pausaMax: 0.8, pausaNova: 0.5, margem: 0.12 }, op || {});
  }
  /**
   * O mapa do pacote de uma amostra: os trechos mantidos (índices de amostra) e as pausas entre
   * eles. Tira o que vem antes da primeira fala e depois da última, corta os trechos marcados e
   * encurta pausas acima de pausaMax para pausaNova. O mesmo mapa serve para prever a duração
   * limpa (medidor de minutos) e para processar (pacote), então os dois sempre batem.
   */
  function mapaProcessamento(an, n, fs, op) {
    op = opcoes(op);
    var fala = an.falaSeg || [], dur = n / fs;
    if (!fala.length || !n) return { pedacos: [], total: 0 };
    var manter = [];
    for (var i = 0; i < fala.length; i++) {
      var a = Math.max(0, fala[i][0] - op.margem), b = Math.min(dur, fala[i][1] + op.margem);
      if (manter.length && a <= manter[manter.length - 1][1]) manter[manter.length - 1][1] = b;
      else manter.push([a, b]);
    }
    if (!op.pausas) manter = [[manter[0][0], manter[manter.length - 1][1]]];
    var cortes = (an.cortes || []).filter(function (c) { return (c[2] === 'estouro' && op.cortarEstouro) || (c[2] === 'fundo' && op.cortarFundo); });
    // Dentro de um trecho de fala, o que sobra de um corte é emendado (sem silêncio). Entre trechos,
    // a pausa é a soma das pausas naturais (nunca o tempo cortado), encurtada se passar de pausaMax.
    var pausaN = Math.round(fs * op.pausaNova), pedacos = [], total = 0, pausaAcum = 0;
    for (var j = 0; j < manter.length; j++) {
      if (j > 0) pausaAcum += manter[j][0] - manter[j - 1][1];
      var partes = cortes.length ? subtrai([manter[j]], cortes) : [manter[j]], emitiu = false;
      for (var k = 0; k < partes.length; k++) {
        if (partes[k][1] - partes[k][0] < 0.15) continue;
        var s0 = Math.floor(partes[k][0] * fs), s1 = Math.min(n, Math.floor(partes[k][1] * fs));
        if (s1 <= s0) continue;
        if (!emitiu) {
          if (pedacos.length && pausaAcum > 0) {
            var gap = pausaAcum > op.pausaMax ? pausaN : Math.round(pausaAcum * fs);
            if (gap > 0) { pedacos.push(gap); total += gap; }
          }
          pausaAcum = 0; emitiu = true;
        }
        pedacos.push([s0, s1]); total += s1 - s0;
      }
    }
    return { pedacos: pedacos, total: total };
  }
  function duracaoLimpa(an, op) { return mapaProcessamento(an, an.n || Math.round(an.duracao * an.fs), an.fs, op).total / an.fs; }
  /** Tira os cortes dos trechos. O terceiro campo marca o pedaço que começa onde um corte terminou:
   *  ali a junção é emendada (transição de 10 ms), sem inserir silêncio. */
  function subtrai(segs, cortes) {
    var out = [];
    segs.forEach(function (s) {
      var partes = [[s[0], s[1], !!s[2]]];
      cortes.forEach(function (c) {
        var nov = [];
        partes.forEach(function (p) {
          if (c[1] <= p[0] || c[0] >= p[1]) { nov.push(p); return; }
          if (c[0] > p[0]) nov.push([p[0], c[0], p[2]]);
          if (c[1] < p[1]) nov.push([c[1], p[1], true]);
        });
        partes = nov;
      });
      partes.forEach(function (p) { out.push(p); });
    });
    return out;
  }
  /** Mínimo numa janela deslizante de raio r (deque monotônico, O(n)). */
  function minimoDeslizante(v, r) {
    var n = v.length, out = new Float32Array(n), dq = new Int32Array(n), h = 0, t = 0, dir = 0;
    for (var i = 0; i < n; i++) {
      while (dir < n && dir <= i + r) { while (t > h && v[dq[t - 1]] >= v[dir]) t--; dq[t++] = dir; dir++; }
      while (dq[h] < i - r) h++;
      out[i] = v[dq[h]];
    }
    return out;
  }
  /**
   * Limitador de pico com antecipação: o ganho desce antes do pico chegar e volta devagar
   * (60 ms), então nenhuma amostra passa do teto e não há distorção de corte.
   * Devolve a maior redução aplicada, em dB.
   */
  function limita(x, fs, tetoDb) {
    var teto = Math.pow(10, tetoDb / 20), n = x.length, req = new Float32Array(n), algum = false;
    for (var i = 0; i < n; i++) { var a = x[i] < 0 ? -x[i] : x[i]; req[i] = a > teto ? teto / a : 1; if (a > teto) algum = true; }
    if (!algum) return 0;
    var r = Math.max(1, Math.round(fs * 0.0015)), er = minimoDeslizante(req, r), soma = new Float64Array(n + 1);
    for (var j = 0; j < n; j++) soma[j + 1] = soma[j] + er[j];
    var solta = 1 - Math.exp(-1 / (fs * 0.06)), g = 1, menor = 1;
    for (var k = 0; k < n; k++) {
      var a0 = Math.max(0, k - r), a1 = Math.min(n, k + r + 1), alvo = (soma[a1] - soma[a0]) / (a1 - a0);
      g = Math.min(alvo, g + (1 - g) * solta);
      x[k] *= g; if (g < menor) menor = g;
    }
    return arred(-db(menor), 1);
  }
  /**
   * Monta a versão limpa de uma amostra pelo mapa, com transição de 10 ms nas junções, filtro de
   * ronco (passa-alta 70 Hz) e volume: RMS da fala no alvo, no máximo maxLimiteDb de limitação,
   * pico no teto. Devolve { audio, ganhoDb, limiteDb, duracao }.
   */
  function processa(x, fs, an, op) {
    op = opcoes(op);
    var mapa = mapaProcessamento(an, x.length, fs, op), out = new Float32Array(mapa.total), pos = 0, fade = Math.round(fs * 0.01);
    mapa.pedacos.forEach(function (p) {
      if (typeof p === 'number') { pos += p; return; }
      var n = p[1] - p[0], f = Math.min(fade, Math.floor(n / 2));
      for (var k = 0; k < n; k++) {
        var g = 1;
        if (k < f) g = k / f; else if (k >= n - f) g = (n - 1 - k) / f;
        out[pos + k] = x[p[0] + k] * g;
      }
      pos += n;
    });
    if (op.ronco) filtra(out, butter('passa-alta', fs, 70, 2), true);
    var ganho = 0, limite = 0;
    if (op.volume && out.length) {
      var q = quadros(out, fs), lim = (an.ruidoDb == null ? -80 : an.ruidoDb) + 12, e = 0, cnt = 0, pk = 0;
      for (var qi = 0; qi < q.n; qi++) if (q.rmsDb[qi] > lim) { e += Math.pow(10, q.rmsDb[qi] / 10); cnt++; }
      for (var z = 0; z < out.length; z++) { var av = out[z] < 0 ? -out[z] : out[z]; if (av > pk) pk = av; }
      if (cnt && pk > 0) {
        ganho = clamp(Math.min(op.alvoRmsDb - dbPot(e / cnt), op.tetoPicoDb + op.maxLimiteDb - db(pk)), -24, 24);
        var gl = Math.pow(10, ganho / 20);
        for (var w = 0; w < out.length; w++) out[w] *= gl;
        limite = limita(out, fs, op.tetoPicoDb);
      }
    }
    return { audio: out, ganhoDb: arred(ganho, 1), limiteDb: limite, duracao: arred(out.length / fs, 2) };
  }
  function paraPCM16(x) {
    var out = new Int16Array(x.length);
    for (var i = 0; i < x.length; i++) { var s = x[i]; s = s > 1 ? 1 : s < -1 ? -1 : s; out[i] = s < 0 ? Math.round(s * 32768) : Math.round(s * 32767); }
    return out;
  }

  /**
   * Empacotador em fluxo: recebe o áudio limpo de cada amostra (Int16, na ordem) e fecha arquivos
   * de no máximo limiteSeg. Amostras no mesmo arquivo ficam separadas por 0,4 s de silêncio.
   * Quando precisa dividir, corta na pausa mais longa dos últimos 8 s antes do limite (nunca no
   * meio de uma palavra, se houver pausa). capSeg limita o total; sobra menor que minArquivoSeg
   * é descartada (a plataforma recusaria). aoFechar recebe { partes: [Int16Array], amostras, origem }.
   */
  function Empacotador(opts) {
    var fs = opts.fs || FS, limite = Math.floor(opts.limiteSeg * fs), SEP = Math.round(0.4 * fs), fade = Math.round(fs * 0.005);
    var cap = opts.capSeg ? Math.floor(opts.capSeg * fs) : Infinity, minArq = Math.round((opts.minArquivoSeg || 0) * fs);
    var atual = null, total = 0, fechados = 0, descartadoSeg = 0, cheio = false;
    function fecha() {
      var a = atual; atual = null;
      if (!a || !a.partes.length) return;
      if (a.amostras < minArq) { descartadoSeg += a.amostras / fs; total -= a.amostras; return; }
      fechados++; opts.aoFechar(a);
    }
    /** Ponto de corte nos últimos 8 s antes de `ate`: a última pausa de verdade (≥ 150 ms); senão a
     *  maior pausa curta (≥ 20 ms); senão `ate` (corte seco, com transição de 5 ms). */
    function corteNaPausa(pcm, de, ate) {
      var ini = Math.max(de + 1, ate - Math.round(8 * fs)), boa = Math.round(fs * 0.15), curta = Math.round(fs * 0.02);
      var run = 0, ultimaBoa = -1, melhorCurta = -1, melhorLen = 0;
      for (var i = ini; i < ate; i++) {
        if (pcm[i] === 0) {
          run++;
          if (run >= boa) ultimaBoa = i - Math.floor(run / 2);
          if (run >= curta && run >= melhorLen) { melhorLen = run; melhorCurta = i - Math.floor(run / 2); }
        } else run = 0;
      }
      return ultimaBoa > de ? ultimaBoa : melhorCurta > de ? melhorCurta : ate;
    }
    function suaviza(pcm, i) {
      for (var k = 1; k <= fade; k++) {
        var g = (k - 1) / fade;
        if (i - k >= 0) pcm[i - k] = Math.round(pcm[i - k] * g);
        if (i + k - 1 < pcm.length) pcm[i + k - 1] = Math.round(pcm[i + k - 1] * g);
      }
    }
    this.adiciona = function (pcm, id) {
      var n = pcm.length, ini = 0;
      if (n < fs * 0.2) return;
      while (ini < n && !cheio) {
        if (atual && limite - atual.amostras - SEP < fs * 3) fecha();
        if (!atual) atual = { partes: [], amostras: 0, origem: [] };
        var sep = atual.partes.length ? SEP : 0, livre = limite - atual.amostras - sep, porCap = false;
        if (cap - total - sep < livre) { livre = cap - total - sep; porCap = true; }
        if (livre < fs) { cheio = true; break; }
        var fim = n - ini <= livre ? n : corteNaPausa(pcm, ini, ini + livre);
        if (fim < n && pcm[fim - 1] !== 0) suaviza(pcm, fim);
        if (sep) { atual.partes.push(new Int16Array(SEP)); atual.amostras += SEP; total += SEP; }
        atual.partes.push(pcm.subarray(ini, fim)); atual.amostras += fim - ini; total += fim - ini;
        atual.origem.push({ amostra: id, ini: ini / fs, fim: fim / fs });
        ini = fim;
        if (ini < n) { if (porCap) cheio = true; else fecha(); }
      }
    };
    this.cheio = function () { return cheio; };
    this.termina = function () { fecha(); return { arquivos: fechados, segundos: total / fs, descartadoSeg: descartadoSeg }; };
  }

  /** Cabeçalho WAV PCM 16 bits mono para nAmostras. */
  function cabecalhoWav(nAmostras, fs) {
    var buf = new ArrayBuffer(44), v = new DataView(buf);
    function str(o, s) { for (var i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); }
    str(0, 'RIFF'); v.setUint32(4, 36 + nAmostras * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, fs, true); v.setUint32(28, fs * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    str(36, 'data'); v.setUint32(40, nAmostras * 2, true);
    return new Uint8Array(buf);
  }
  /** WAV inteiro (testes e tomadas gravadas). Aceita Float32Array ou Int16Array. */
  function wav16(x, fs) {
    var pcm = x instanceof Int16Array ? x : paraPCM16(x), out = new Uint8Array(44 + pcm.length * 2);
    out.set(cabecalhoWav(pcm.length, fs), 0);
    out.set(new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.length * 2), 44);
    return out;
  }
  /** Lê um WAV PCM 8/16/24/32 bits ou float32. */
  function leWav(u8) {
    var v = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    function tag(o) { return String.fromCharCode(u8[o], u8[o + 1], u8[o + 2], u8[o + 3]); }
    if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('Não é um WAV.');
    var o = 12, fmt = null, dados = null;
    while (o + 8 <= u8.length) {
      var id = tag(o), tam = v.getUint32(o + 4, true);
      if (id === 'fmt ') fmt = { formato: v.getUint16(o + 8, true), canais: v.getUint16(o + 10, true), fs: v.getUint32(o + 12, true), bits: v.getUint16(o + 22, true) };
      else if (id === 'data') { dados = { ini: o + 8, tam: Math.min(tam, u8.length - o - 8) }; break; }
      o += 8 + tam + (tam % 2);
    }
    if (!fmt || !dados) throw new Error('WAV sem formato ou sem dados.');
    var bps = fmt.bits / 8, n = Math.floor(dados.tam / (bps * fmt.canais)), canais = [];
    for (var c = 0; c < fmt.canais; c++) canais.push(new Float32Array(n));
    for (var i = 0; i < n; i++) for (var ch = 0; ch < fmt.canais; ch++) {
      var p = dados.ini + (i * fmt.canais + ch) * bps, s;
      if (fmt.formato === 3 && fmt.bits === 32) s = v.getFloat32(p, true);
      else if (fmt.bits === 16) s = v.getInt16(p, true) / 32768;
      else if (fmt.bits === 24) { var b = (u8[p] | (u8[p + 1] << 8) | (u8[p + 2] << 16)); if (b & 0x800000) b -= 0x1000000; s = b / 8388608; }
      else if (fmt.bits === 32) s = v.getInt32(p, true) / 2147483648;
      else s = (u8[p] - 128) / 128;
      canais[ch][i] = s;
    }
    return { fs: fmt.fs, canais: canais };
  }

  // ───────────────────────── .zip (STORE)
  var CRC_TABLE = (function () {
    var t = new Uint32Array(256);
    for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1); t[n] = c >>> 0; }
    return t;
  })();
  /** CRC-32; passe o resultado anterior para continuar de onde parou. */
  function crc32(bytes, anterior) {
    var c = anterior == null ? 0xffffffff : (anterior ^ 0xffffffff) >>> 0;
    for (var i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }
  function utf8(s) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(s);
    return Uint8Array.from(Buffer.from(s, 'utf8'));
  }
  /**
   * Cabeçalhos do zip para montar como Blob no navegador (sem juntar tudo num array só).
   * entradas: [{ caminho, tamanho, crc }] na ordem. Devolve { locais: [Uint8Array], final: Uint8Array }.
   */
  function zipCabecalhos(entradas, data) {
    var now = data || new Date(), offset = 0, locais = [], centrais = [];
    var dosTime = ((now.getHours() & 31) << 11) | ((now.getMinutes() & 63) << 5) | ((now.getSeconds() / 2) & 31);
    var dosDate = (((now.getFullYear() - 1980) & 127) << 9) | (((now.getMonth() + 1) & 15) << 5) | (now.getDate() & 31);
    entradas.forEach(function (f) {
      var nome = utf8(f.caminho), lh = new Uint8Array(30 + nome.length), lv = new DataView(lh.buffer);
      lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint16(6, 0x800, true); lv.setUint16(8, 0, true);
      lv.setUint16(10, dosTime, true); lv.setUint16(12, dosDate, true); lv.setUint32(14, f.crc, true);
      lv.setUint32(18, f.tamanho, true); lv.setUint32(22, f.tamanho, true); lv.setUint16(26, nome.length, true); lv.setUint16(28, 0, true);
      lh.set(nome, 30);
      var ch = new Uint8Array(46 + nome.length), cv = new DataView(ch.buffer);
      cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(8, 0x800, true);
      cv.setUint16(10, 0, true); cv.setUint16(12, dosTime, true); cv.setUint16(14, dosDate, true); cv.setUint32(16, f.crc, true);
      cv.setUint32(20, f.tamanho, true); cv.setUint32(24, f.tamanho, true); cv.setUint16(28, nome.length, true); cv.setUint32(42, offset, true);
      ch.set(nome, 46);
      locais.push(lh); centrais.push(ch); offset += lh.length + f.tamanho;
    });
    var cdSize = centrais.reduce(function (a, c) { return a + c.length; }, 0), fim = new Uint8Array(22), ev = new DataView(fim.buffer);
    ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, entradas.length, true); ev.setUint16(10, entradas.length, true);
    ev.setUint32(12, cdSize, true); ev.setUint32(16, offset, true);
    var final = new Uint8Array(cdSize + 22), p = 0;
    centrais.forEach(function (c) { final.set(c, p); p += c.length; });
    final.set(fim, p);
    return { locais: locais, final: final };
  }
  /** Zip inteiro em memória (testes e pacotes pequenos). arquivos: [{ caminho, dados: Uint8Array|string }]. */
  function zip(arquivos) {
    var dados = arquivos.map(function (f) { return typeof f.dados === 'string' ? utf8(f.dados) : f.dados; });
    var cab = zipCabecalhos(arquivos.map(function (f, i) { return { caminho: f.caminho, tamanho: dados[i].length, crc: crc32(dados[i]) }; }));
    var total = cab.final.length; dados.forEach(function (d, i) { total += cab.locais[i].length + d.length; });
    var out = new Uint8Array(total), pos = 0;
    dados.forEach(function (d, i) { out.set(cab.locais[i], pos); pos += cab.locais[i].length; out.set(d, pos); pos += d.length; });
    out.set(cab.final, pos);
    return out;
  }

  return {
    VERSAO: VERSAO, FS: FS, LIMITE_MIN_ARQUIVO: LIMITE_MIN_ARQUIVO, LIMITE_MB_ARQUIVO: LIMITE_MB_ARQUIVO, CONFERIDO_EM: CONFERIDO_EM,
    PLATAFORMAS: PLATAFORMAS, plataforma: plataforma, LIMITES: LIMITES, NIVEIS: NIVEIS,
    clamp: clamp, db: db, percentil: percentil, mediana: mediana, arred: arred, fmtTempo: fmtTempo, fmtNum: fmtNum, escapeHTML: escapeHTML, slug: slug,
    mixMono: mixMono, biquad: biquad, butter: butter, filtra: filtra, coefsK: coefsK, lufs: lufs,
    fftInPlace: fftInPlace, espectroPot: espectroPot, quadros: quadros, marcaFala: marcaFala, segmentos: segmentos,
    clipagens: clipagens, banda: banda, reverberacao: reverberacao, decima: decima, yinQuadro: yinQuadro, entonacao: entonacao, semitons: semitons,
    analisa: analisa, veredito: veredito, sonograma: sonograma,
    opcoes: opcoes, mapaProcessamento: mapaProcessamento, duracaoLimpa: duracaoLimpa, processa: processa, limita: limita, subtrai: subtrai, paraPCM16: paraPCM16,
    Empacotador: Empacotador, cabecalhoWav: cabecalhoWav, wav16: wav16, leWav: leWav,
    crc32: crc32, utf8: utf8, zipCabecalhos: zipCabecalhos, zip: zip
  };
});
