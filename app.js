/**
 * Banco de Voz IA — interface (Sonógrafo).
 * O motor (voz-engine.js) mede, limpa e empacota; o worker (voz-worker.js) roda o motor fora da
 * página; o AudioWorklet (gravador-worklet.js) grava o microfone sem compressão. Aqui ficam as
 * telas, a decodificação (Web Audio), o banco no IndexedDB deste navegador e o plano com IA
 * (voz-ia.js), que recebe só números e respostas.
 * Nenhum áudio sai do navegador.
 */
(function () {
  'use strict';
  var E = window.VozEngine, IA = window.VozIA;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var FS = E.FS, PREFIXO = 'banco-de-voz-ia_';
  var PAPEL = [247, 247, 242], CARBONO = [18, 22, 20];

  var PERGUNTAS = [
    'Conte como você explicaria o seu trabalho para alguém que nunca ouviu falar dele.',
    'Qual foi o maior erro que você já cometeu no trabalho, e o que aprendeu com ele?',
    'Descreva um dia normal seu, do café da manhã até a hora de dormir.',
    'Conte uma história engraçada que aconteceu com você ou com alguém da família.',
    'Que conselho você daria para quem está começando na sua área?',
    'Fale de um lugar que você visitou e quer voltar. Por quê?',
    'Explique, passo a passo, uma receita que você sabe de cor.',
    'O que você faria se ganhasse um mês de férias amanhã?',
    'Conte como você conheceu uma pessoa importante na sua vida.',
    'Qual é a pergunta que os seus clientes mais fazem, e o que você responde?',
    'Fale de um livro, filme ou série que mudou o seu jeito de pensar.',
    'Descreva o lugar onde você cresceu: as ruas, os vizinhos, os cheiros.',
    'Conte uma vez em que você ficou muito nervoso e como resolveu.',
    'Explique para uma criança de 10 anos o que você faz no trabalho.',
    'Do que você mais se orgulha nos últimos 12 meses?',
    'Grave como se fosse um áudio para um amigo, contando a sua semana.'
  ];
  var FRASES = [
    'O carro verde parou na porta da farmácia às quatro da tarde.',
    'Três pratos de trigo para três tigres tristes.',
    'Os meninos estavam desesperados atrás do ônibus das dez.',
    'A gente vai ver o mar e depois tomar um açaí na praia.',
    'Pode deixar que amanhã de manhã eu resolvo isso com calma.',
    'O leite está quente demais, espera esfriar um pouquinho.',
    'Ninguém sabe onde ficou a chave do portão da garagem.',
    'Que delícia de pão de queijo com café coado na hora!',
    'Ela disse que vem, mas só depois do almoço de domingo.',
    'O jornal falou que vai chover forte no sul e no sudeste.'
  ];
  var GUIAS = {
    'eleven-ivc': ['Na ElevenLabs, abra a área de vozes e escolha criar um clone instantâneo (Instant Voice Clone).', 'Envie todos os arquivos da pasta audios/ do pacote.', 'Confirme que a voz é sua ou que você tem autorização para usá-la.', 'Gere um teste com um texto seu (ou o do plano com IA) e compare com a sua voz de verdade.'],
    'eleven-pvc': ['Na ElevenLabs (plano Creator ou acima), abra a área de vozes e escolha o clone profissional (Professional Voice Clone).', 'Envie todos os arquivos da pasta audios/ do pacote.', 'Faça a verificação por voz com o mesmo microfone que usou nas gravações.', 'O treino leva algumas horas. Depois, teste com um texto seu (ou o do plano com IA).'],
    'heygen-ic': ['Na HeyGen, abra a área de vozes e crie um clone instantâneo de voz.', 'Envie o arquivo único da pasta audios/ do pacote.', 'Teste a voz num vídeo curto antes de usar no avatar.'],
    'heygen-pvc': ['Na HeyGen, ative o clone profissional de voz (complemento pago).', 'Envie os arquivos da pasta audios/ do pacote (até 30).', 'Teste a voz num vídeo curto antes de usar no avatar.'],
    'fish': ['No Fish Audio, crie um novo modelo de voz.', 'Envie os trechos da pasta audios/ do pacote (até 20).', 'Se a voz soar robótica, grave mais um ou dois minutos e refaça.'],
    'outra': ['Envie os arquivos da pasta audios/ na plataforma do clone.', 'Confira na plataforma o tempo mínimo e o limite por arquivo.']
  };

  var S = novoEstado();
  var wired = false, salvando = null, ctrlIA = null, fila = [], processando = false, pararMontagem = false, urlZip = null;
  var player = { audio: null, url: null, id: null, tipo: null, botao: null };

  function novoEstado() {
    return { versao: 1, amostras: [], contador: 0, plataforma: 'eleven-ivc', formato: 'mp3', nomeVoz: '', respostas: { uso: '', nicho: '', sotaque: '', estilo: 'conversa', onde: '' }, plano: null, planoEm: null, aba: 'amostras' };
  }

  // ───────────────────────── avisos e utilidades
  var toastT = null;
  function toast(msg, erro) {
    var t = $('#toast'); if (!t) return;
    t.textContent = msg; t.className = 'toast' + (erro ? ' is-error' : ''); t.hidden = false;
    clearTimeout(toastT); toastT = setTimeout(function () { t.hidden = true; }, erro ? 7000 : 4200);
  }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function icone(id) { var s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('aria-hidden', 'true'); var u = document.createElementNS('http://www.w3.org/2000/svg', 'use'); u.setAttribute('href', '#' + id); s.appendChild(u); return s; }
  function n2(n) { return String(n).padStart(2, '0'); }
  function dataCurta(iso) { var d = new Date(iso); return isNaN(d) ? '' : n2(d.getDate()) + '/' + n2(d.getMonth() + 1); }
  function dataHora(iso) { var d = new Date(iso); return isNaN(d) ? '' : n2(d.getDate()) + '/' + n2(d.getMonth() + 1) + ' ' + n2(d.getHours()) + 'h' + n2(d.getMinutes()); }
  function hoje() { var d = new Date(); return n2(d.getDate()) + '/' + n2(d.getMonth() + 1) + '/' + d.getFullYear(); }
  function mb(b) { return E.fmtNum(b / 1048576, b < 10485760 ? 1 : 0) + ' MB'; }
  function plat() { return E.plataforma(S.plataforma); }

  // ───────────────────────── IndexedDB: estado, áudios e sonogramas (COR-061: confere os depósitos)
  var DBN = 'banco-de-voz-ia', LOJAS = ['kv', 'blobs', 'sons'];
  function abreDB(tentou) {
    return new Promise(function (resolve) {
      if (!window.indexedDB) return resolve(null);
      var req;
      try { req = indexedDB.open(DBN, 1); } catch (e) { return resolve(null); }
      req.onupgradeneeded = function () { var db = req.result; LOJAS.forEach(function (l) { if (!db.objectStoreNames.contains(l)) db.createObjectStore(l); }); };
      req.onsuccess = function () {
        var db = req.result;
        if (LOJAS.some(function (l) { return !db.objectStoreNames.contains(l); })) {
          db.close();
          if (tentou) return resolve(null);
          var del = indexedDB.deleteDatabase(DBN);
          del.onsuccess = del.onerror = function () { abreDB(true).then(resolve); };
          return;
        }
        resolve(db);
      };
      req.onerror = function () { resolve(null); };
    });
  }
  var avisouGravacao = false;
  function dbPut(loja, chave, val) {
    return abreDB().then(function (db) {
      if (!db) throw new Error('sem IndexedDB');
      return new Promise(function (res, rej) { var tx = db.transaction(loja, 'readwrite'); tx.objectStore(loja).put(val, chave); tx.oncomplete = function () { db.close(); res(); }; tx.onerror = tx.onabort = function () { db.close(); rej(tx.error); }; });
    }).catch(function () { if (!avisouGravacao) { avisouGravacao = true; toast('Este navegador não deixou guardar o banco (modo privado ou sem espaço). Monte e baixe o pacote antes de fechar a aba.', true); } });
  }
  function dbGet(loja, chave) {
    return abreDB().then(function (db) {
      if (!db) return null;
      return new Promise(function (res) { var tx = db.transaction(loja, 'readonly'); var rq = tx.objectStore(loja).get(chave); rq.onsuccess = function () { db.close(); res(rq.result == null ? null : rq.result); }; rq.onerror = function () { db.close(); res(null); }; });
    }).catch(function () { return null; });
  }
  function dbDel(loja, chave) {
    return abreDB().then(function (db) {
      if (!db) return;
      return new Promise(function (res) { var tx = db.transaction(loja, 'readwrite'); tx.objectStore(loja).delete(chave); tx.oncomplete = tx.onerror = function () { db.close(); res(); }; });
    }).catch(function () {});
  }
  function dbLimpa() { return new Promise(function (res) { try { var d = indexedDB.deleteDatabase(DBN); d.onsuccess = d.onerror = d.onblocked = function () { res(); }; } catch (e) { res(); } }); }
  function salva() { clearTimeout(salvando); salvando = setTimeout(function () { dbPut('kv', 'estado', JSON.parse(JSON.stringify(S))); }, 300); }
  // Áudios que só existem na memória (o navegador não deixou guardar): o pacote ainda funciona nesta aba.
  var blobsMemoria = new Map(), sonsMemoria = new Map();
  function pegaBlob(id) { if (blobsMemoria.has(id)) return Promise.resolve(blobsMemoria.get(id)); return dbGet('blobs', id); }
  function pegaSon(id) { if (sonsMemoria.has(id)) return Promise.resolve(sonsMemoria.get(id)); return dbGet('sons', id); }

  // ───────────────────────── worker
  var worker = null, wSeq = 0, wPend = new Map();
  function trabalho(msg, transfer, onProgresso) {
    if (!worker) {
      worker = new Worker('voz-worker.js');
      worker.onmessage = function (ev) {
        var m = ev.data, p = wPend.get(m.id); if (!p) return;
        if (m.tipo === 'progresso') { if (p.prog) p.prog(m.f); return; }
        wPend.delete(m.id);
        if (m.tipo === 'ok') p.res(m); else p.rej(new Error(m.msg || 'Falha no processamento.'));
      };
      worker.onerror = function (e) { wPend.forEach(function (p) { p.rej(new Error('O processamento parou: ' + (e.message || 'erro no worker') + '. Recarregue a página.')); }); wPend.clear(); worker = null; };
    }
    return new Promise(function (res, rej) { var id = ++wSeq; wPend.set(id, { res: res, rej: rej, prog: onProgresso }); msg.id = id; worker.postMessage(msg, transfer || []); });
  }

  // ───────────────────────── decodificação (Web Audio, na página)
  function duracaoPrevia(blob, video) {
    return new Promise(function (res) {
      var m = document.createElement(video ? 'video' : 'audio'), url = URL.createObjectURL(blob), feito = false;
      function fim(v) { if (feito) return; feito = true; URL.revokeObjectURL(url); m.removeAttribute('src'); res(v); }
      m.preload = 'metadata'; m.muted = true;
      m.onloadedmetadata = function () { fim(isFinite(m.duration) ? m.duration : null); };
      m.onerror = function () { fim(null); };
      setTimeout(function () { fim(null); }, 5000);
      m.src = url;
    });
  }
  function decodifica(blob) {
    return blob.arrayBuffer().then(function (buf) {
      var Ctx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
      var ctx = new Ctx(1, 1, FS);
      return new Promise(function (res, rej) {
        var p = ctx.decodeAudioData(buf, res, rej);
        if (p && p.then) p.then(res, rej);
      });
    }).then(function (ab) {
      if (!ab || !ab.length) throw new Error('vazio');
      var mono = new Float32Array(ab.length);
      mono.set(ab.getChannelData(0));
      if (ab.numberOfChannels > 1) {
        for (var c = 1; c < ab.numberOfChannels; c++) { var ch = ab.getChannelData(c); for (var i = 0; i < mono.length; i++) mono[i] += ch[i]; }
        for (var j = 0; j < mono.length; j++) mono[j] /= ab.numberOfChannels;
      }
      return mono;
    }, function () {
      throw new Error('o navegador não conseguiu abrir: o arquivo pode estar corrompido ou num formato que ele não lê. Áudio .opus no Safari: use o Chrome. Vídeo: exporte só o áudio (.m4a ou .mp3) e tente de novo.');
    });
  }
  function ehVideo(f) { return /^video\//.test(f.type || '') || /\.(mp4|mov|webm|3gp|m4v)$/i.test(f.name || ''); }
  function ehAudioOuVideo(f) { return /^(audio|video)\//.test(f.type || '') || /\.(opus|ogg|oga|m4a|mp3|wav|aac|flac|webm|mp4|mov|3gp|m4v|amr|wma)$/i.test(f.name || ''); }

  // ───────────────────────── fila de análise
  var falhasLote = 0;
  function recusa(nome, motivo) {
    var li = el('li');
    li.appendChild(el('strong', null, nome));
    li.appendChild(document.createTextNode(' — ' + motivo));
    $('#recusados-lista').appendChild(li);
    $('#recusados').hidden = false;
    falhasLote++;
  }
  function adicionaArquivos(lista) {
    lista.forEach(function (f) { fila.push({ blob: f, nome: f.name || 'arquivo', origem: 'arquivo', video: ehVideo(f) }); });
    rodaFila();
  }
  function rodaFila() {
    if (processando) return;
    var item = fila.shift();
    var caixa = $('#fila');
    if (!item) {
      caixa.hidden = true; caixa.textContent = '';
      // One notice per batch: the reasons stay in the list under the drop area (a toast per file replaced the previous one).
      if (falhasLote) toast(falhasLote === 1 ? '1 arquivo não abriu: o motivo está na lista «Não abriram».' : falhasLote + ' arquivos não abriram: os motivos estão na lista «Não abriram».', true);
      falhasLote = 0;
      return;
    }
    processando = true; caixa.hidden = false;
    function status(txt) { caixa.textContent = ''; caixa.appendChild(el('span', 'fila-rotulo', 'Medindo')); caixa.appendChild(el('span', 'fila-txt', item.nome + ' · ' + txt + (fila.length ? ' · mais ' + fila.length + ' na fila' : ''))); }
    status('abrindo…');
    analisaItem(item, status).then(function () { processando = false; rodaFila(); }, function (err) {
      recusa(item.nome, err.message);
      processando = false; rodaFila();
    });
  }
  function analisaItem(item, status) {
    var b = item.blob;
    if (item.origem === 'arquivo' && !ehAudioOuVideo(b)) return Promise.reject(new Error('não é áudio nem vídeo.'));
    if (b.size > E.LIMITE_MB_ARQUIVO * 1048576) return Promise.reject(new Error('arquivo maior que ' + E.LIMITE_MB_ARQUIVO + ' MB. Exporte só o áudio ou corte em partes.'));
    return (item.origem === 'arquivo' ? duracaoPrevia(b, item.video) : Promise.resolve(null)).then(function (d) {
      if (d && d > E.LIMITE_MIN_ARQUIVO * 60 + 5) throw new Error('tem ' + E.fmtTempo(d) + '. O limite é de ' + E.LIMITE_MIN_ARQUIVO + ' minutos por arquivo (memória do navegador): corte em partes e envie as partes.');
      status('abrindo o áudio…');
      return decodifica(b);
    }).then(function (x) {
      if (x.length > (E.LIMITE_MIN_ARQUIVO * 60 + 5) * FS) throw new Error('passa de ' + E.LIMITE_MIN_ARQUIVO + ' minutos. Corte em partes e envie as partes.');
      if (x.length < FS * 0.5) throw new Error('é curto demais (menos de meio segundo).');
      status('medindo…');
      return trabalho({ tipo: 'analisa', buffer: x.buffer, fs: FS, cols: 900, rows: 150 }, [x.buffer], function (f) { status('medindo… ' + Math.round(f * 100) + '%'); });
    }).then(function (r) {
      S.contador += 1;
      var id = 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
      var a = { id: id, n: S.contador, nome: item.nome, origem: item.origem, tamanho: b.size, criado: new Date().toISOString(), an: r.an, vd: r.vd, decisao: 'auto', op: { cortarFundo: true } };
      var son = { cols: r.son.cols, rows: r.son.rows, fMax: r.son.fMax, data: r.son.data };
      blobsMemoria.set(id, b); sonsMemoria.set(id, son);
      return Promise.all([dbPut('blobs', id, b), dbPut('sons', id, son)]).then(function () {
        if (!avisouGravacao) { blobsMemoria.delete(id); sonsMemoria.delete(id); }
        S.amostras.push(a); salva();
        if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {});
        renderAmostras(); atualizaFita();
        toast('Amostra ' + n2(a.n) + ': ' + E.NIVEIS[a.vd.nivel].longo.toLowerCase() + '.');
      });
    });
  }

  // ───────────────────────── decisão de uso e contas do contador
  function opDa(a) { return { cortarFundo: !(a.op && a.op.cortarFundo === false) }; }
  function usa(a) { return a.decisao === 'usar' || (a.decisao === 'auto' && a.vd.nivel !== 'descartar'); }
  function limpaSeg(a) { return E.duracaoLimpa(a.an, opDa(a)); }
  function amostrasUsadas() {
    return S.amostras.filter(usa).slice().sort(function (x, y) {
      var o = E.NIVEIS[x.vd.nivel].ordem - E.NIVEIS[y.vd.nivel].ordem;
      return o || (y.an.snrDb - x.an.snrDb) || (x.n - y.n);
    });
  }
  function contas() {
    var p = plat(), cap = p.capSeg || Infinity, apta = 0, ress = 0, total = 0, forcada = 0;
    amostrasUsadas().forEach(function (a) {
      var s = limpaSeg(a), cabe = Math.max(0, Math.min(s, cap - total));
      total += cabe;
      if (a.vd.nivel === 'apta') apta += cabe; else ress += cabe;
      if (a.vd.nivel === 'descartar') forcada += cabe;
    });
    return { apta: apta, ressalva: ress, forcada: forcada, total: total, cheio: isFinite(cap) && total >= cap - 0.5 };
  }
  function atualizaFita() {
    var p = plat(), c = contas(), max = Math.max(p.alvoSeg * 1.25, p.minSeg * 1.5, c.total * 1.05);
    $('#fita-valor').textContent = E.fmtTempo(c.total);
    $('#fita-alvo').textContent = E.fmtTempo(p.alvoSeg);
    $('#fita-apta').style.width = (100 * c.apta / max) + '%';
    $('#fita-ressalva').style.width = (100 * c.ressalva / max) + '%';
    $('#marca-min').style.left = (100 * p.minSeg / max) + '%';
    $('#marca-alvo').style.left = (100 * p.alvoSeg / max) + '%';
    var barra = $('#fita-barra');
    barra.setAttribute('aria-valuemax', String(Math.round(p.alvoSeg)));
    barra.setAttribute('aria-valuenow', String(Math.round(c.total)));
    barra.setAttribute('aria-valuetext', E.fmtTempo(c.total) + ' de ' + E.fmtTempo(p.alvoSeg) + ' ideais');
    var falta = p.minSeg - c.total, leg;
    if (!S.amostras.length) leg = 'Adicione ou grave amostras para encher a fita.';
    else if (falta > 0.5) leg = 'Faltam ' + E.fmtTempo(falta) + ' para o mínimo da plataforma.';
    else if (c.total < p.alvoSeg - 0.5) leg = 'Já passou do mínimo. Faltam ' + E.fmtTempo(p.alvoSeg - c.total) + ' para o ideal.';
    else leg = c.cheio ? 'Cheio: o pacote usa até ' + E.fmtTempo(p.capSeg) + ', começando pelas amostras aptas.' : 'Chegou ao ideal da plataforma.';
    if (c.ressalva > 0.5) {
      var soRessalva = c.ressalva - c.forcada;
      leg += ' ' + E.fmtTempo(c.apta) + ' apta' + (soRessalva > 0.5 ? ' + ' + E.fmtTempo(soRessalva) + ' com ressalva' : '') + (c.forcada > 0.5 ? ' + ' + E.fmtTempo(c.forcada) + ' que estava para descartar e você escolheu usar' : '') + '.';
    }
    $('#fita-legenda').textContent = leg;
    renderPacote();
  }

  // ───────────────────────── sonograma anotado
  function rampa(v) {
    var t = Math.pow(v, 1.5);
    return [Math.round(PAPEL[0] + (CARBONO[0] - PAPEL[0]) * t), Math.round(PAPEL[1] + (CARBONO[1] - PAPEL[1]) * t), Math.round(PAPEL[2] + (CARBONO[2] - PAPEL[2]) * t)];
  }
  var RAMPA = (function () { var t = []; for (var i = 0; i < 256; i++) t.push(rampa(i / 255)); return t; })();
  function hachura(ctx, x0, y0, x1, y1, cor, passo) {
    ctx.save(); ctx.beginPath(); ctx.rect(x0, y0, x1 - x0, y1 - y0); ctx.clip();
    ctx.strokeStyle = cor; ctx.lineWidth = 2;
    for (var k = x0 - (y1 - y0); k < x1; k += passo) { ctx.beginPath(); ctx.moveTo(k, y1); ctx.lineTo(k + (y1 - y0), y0); ctx.stroke(); }
    ctx.restore();
  }
  function desenhaSonograma(wrap, son, a) {
    var cv = $('canvas', wrap), W = son.cols, H = son.rows, ESC = 2;
    cv.width = W * ESC; cv.height = H * ESC;
    var ctx = cv.getContext('2d'), off = document.createElement('canvas');
    off.width = W; off.height = H;
    var octx = off.getContext('2d'), img = octx.createImageData(W, H), d = new Uint8Array(son.data);
    for (var i = 0; i < W * H; i++) { var c = RAMPA[d[i]]; img.data[i * 4] = c[0]; img.data[i * 4 + 1] = c[1]; img.data[i * 4 + 2] = c[2]; img.data[i * 4 + 3] = 255; }
    octx.putImageData(img, 0, 0);
    ctx.imageSmoothingEnabled = true; ctx.drawImage(off, 0, 0, cv.width, cv.height);
    var w = cv.width, h = cv.height, an = a.an, dur = an.duracao || 1, LAR = 'rgba(196,65,15,', marcas = $('.sono-marcas', wrap);
    marcas.textContent = '';
    function rotulo(txt, xPct, yPct, cls) {
      var s = el('span', 'sono-rotulo' + (cls ? ' ' + cls : ''), txt);
      s.style.left = Math.min(Math.max(xPct, 0), 100) + '%'; s.style.top = Math.min(Math.max(yPct, 0), 100) + '%';
      // perto das bordas o rótulo cresce para dentro do papel, não para fora
      if (cls === 'sono-rotulo-topo') s.style.transform = xPct < 10 ? 'translate(0, 18px)' : xPct > 90 ? 'translate(-100%, 18px)' : '';
      if (cls === 'sono-rotulo-baixo' && xPct > 70) s.style.transform = 'translate(-100%, -100%)';
      marcas.appendChild(s); return s;
    }
    // corte de banda: tudo acima da linha some no áudio
    if (an.corteBanda) {
      var y = (1 - an.bandaKhz * 1000 / son.fMax) * h;
      hachura(ctx, 0, 0, w, y, LAR + '0.28)', 14);
      ctx.save(); ctx.strokeStyle = LAR + '1)'; ctx.lineWidth = 3; ctx.setLineDash([14, 8]); ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); ctx.restore();
      var rc = rotulo('Corte em ' + E.fmtNum(an.bandaKhz, 1) + ' kHz', 1.5, 100 * y / h, 'sono-rotulo-corte');
      rc.appendChild(el('span', 'sono-rotulo-extra', ': acima disso a sua voz sumiu'));
    }
    // trechos que o pacote corta
    var op = opDa(a), nFundo = (an.cortes || []).filter(function (c) { return c[2] === 'fundo'; }).length, rotulouFundo = false;
    (an.cortes || []).forEach(function (c) {
      var ativo = c[2] === 'estouro' || op.cortarFundo;
      var x0 = c[0] / dur * w, x1 = Math.max(x0 + 4, c[1] / dur * w);
      if (ativo) hachura(ctx, x0, 0, x1, h, LAR + '0.55)', 8);
      ctx.save(); ctx.strokeStyle = LAR + (ativo ? '1)' : '0.5)'); ctx.lineWidth = 2; ctx.strokeRect(x0, 1, x1 - x0, h - 2); ctx.restore();
      if (c[2] === 'fundo' && !rotulouFundo) {
        // um rótulo só para todos os trechos (o corte liga e desliga junto)
        rotulouFundo = true;
        rotulo('Outra voz?' + (nFundo > 1 ? ' ' + nFundo + ' trechos' : '') + (ativo ? (nFundo > 1 ? ' (cortados)' : ' (cortado)') : (nFundo > 1 ? ' (mantidos)' : ' (mantido)')), 100 * x0 / w, 92, 'sono-rotulo-baixo');
      }
    });
    // estouros: tiques no alto
    (an.clipEventos || []).forEach(function (e, k) {
      var x = e[0] / dur * w;
      ctx.save(); ctx.fillStyle = LAR + '1)'; ctx.beginPath(); ctx.moveTo(x - 9, 0); ctx.lineTo(x + 9, 0); ctx.lineTo(x, 16); ctx.closePath(); ctx.fill(); ctx.restore();
      if (k === 0) rotulo(an.clipEventos.length === 1 ? 'Estouro' : an.clipEventos.length + ' estouros', 100 * x / w, 2, 'sono-rotulo-topo');
    });
    var escala = $('.escala-khz', wrap); escala.textContent = '';
    [0, 5, 10, 15, 20].forEach(function (k) {
      if (k * 1000 > son.fMax) return;
      var s = el('span', null, k ? String(k) : '0 kHz'); s.style.top = (100 * (1 - k * 1000 / son.fMax)) + '%'; escala.appendChild(s);
    });
    cv.setAttribute('aria-label', 'Sonograma da amostra ' + n2(a.n) + '. ' + (an.corteBanda ? 'Corte de compressão em ' + E.fmtNum(an.bandaKhz, 1) + ' kHz. ' : 'Banda cheia. ') + (an.clipEventos.length ? an.clipEventos.length + ' estouros. ' : '') + (an.vozFundo.length ? 'Possível outra voz em ' + an.vozFundo.length + ' trechos.' : ''));
  }

  // ───────────────────────── lista de amostras
  var LEIT = [
    ['Banda', function (an) { return an.corteBanda ? E.fmtNum(an.bandaKhz, 1) + ' kHz' : 'cheia'; }, function (an) { return an.corteBanda && an.bandaKhz < E.LIMITES.bandaRessalva; }],
    ['Fala/ruído', function (an) { return E.fmtNum(an.snrDb, 0) + ' dB'; }, function (an) { return an.snrDb < E.LIMITES.snrRessalva; }],
    ['Volume', function (an) { return an.lufs == null ? '—' : E.fmtNum(an.lufs, 0) + ' LUFS'; }, function (an) { return an.lufs != null && an.lufs < E.LIMITES.lufsBaixo; }],
    ['Eco', function (an) { return an.eco == null ? '—' : an.eco < 0.35 ? 'seco' : E.fmtNum(an.eco, 1) + ' s'; }, function (an) { return an.eco != null && an.eco > E.LIMITES.ecoRessalva; }],
    ['Entonação', function (an) { var e = an.entonacao; return e.classe === 'indefinida' ? '—' : e.classe + ' (' + E.fmtNum(e.desvioSt, 1) + ' st)'; }, function (an) { return an.entonacao.classe === 'plana'; }],
    ['Fala', function (an) { return an.falaPct + '%'; }, function () { return false; }]
  ];
  function rotuloOrigem(a) { return a.origem === 'gravacao' ? 'Gravação daqui' : a.nome; }
  function decisaoTexto(a) {
    if (a.decisao === 'usar') return 'Você escolheu usar.';
    if (a.decisao === 'nao') return 'Você deixou de fora.';
    return a.vd.nivel === 'descartar' ? 'Automático: fica de fora (troque se quiser usar).' : 'Automático: vai no pacote.';
  }
  function renderAmostras() {
    var lista = $('#lista-amostras');
    $('#vazio').hidden = S.amostras.length > 0;
    lista.textContent = '';
    S.amostras.forEach(function (a) { lista.appendChild(cartaoAmostra(a)); });
  }
  function cartaoAmostra(a) {
    var an = a.an, nv = a.vd.nivel, art = el('article', 'amostra amostra-' + nv);
    art.setAttribute('data-id', a.id);
    var fic = el('header', 'ficha');
    fic.appendChild(el('h3', 'ficha-n', 'Amostra ' + n2(a.n)));
    var campos = el('dl', 'ficha-campos');
    [['Origem', rotuloOrigem(a)], ['Duração', E.fmtTempo(an.duracao)], ['Aproveitável', E.fmtTempo(limpaSeg(a))], ['Data', dataCurta(a.criado)]].forEach(function (c) {
      var g = el('div', 'ficha-campo'); g.appendChild(el('dt', null, c[0])); g.appendChild(el('dd', c[0] === 'Origem' ? 'ficha-origem' : null, c[1])); campos.appendChild(g);
    });
    fic.appendChild(campos);
    fic.appendChild(el('p', 'carimbo carimbo-' + nv, E.NIVEIS[nv].rotulo));
    art.appendChild(fic);

    var wrap = el('div', 'sono');
    var papel = el('div', 'sono-papel');
    var cv = el('canvas', 'sono-canvas'); cv.setAttribute('role', 'img');
    papel.appendChild(cv); papel.appendChild(el('div', 'sono-marcas'));
    wrap.appendChild(papel); wrap.appendChild(el('div', 'escala-khz'));
    var tempo = el('div', 'sono-tempo'); tempo.appendChild(el('span', null, '0:00')); tempo.appendChild(el('span', null, E.fmtTempo(an.duracao))); wrap.appendChild(tempo);
    art.appendChild(wrap);
    pegaSon(a.id).then(function (son) { if (son) desenhaSonograma(wrap, son, a); else papel.appendChild(el('p', 'sono-falta', 'Sonograma indisponível neste navegador.')); });

    var leit = el('dl', 'leituras');
    LEIT.forEach(function (L) { var g = el('div', 'leitura' + (L[2](an) ? ' leitura-alerta' : '')); g.appendChild(el('dt', null, L[0])); g.appendChild(el('dd', null, L[1](an))); leit.appendChild(g); });
    art.appendChild(leit);

    if (a.vd.motivos.length) {
      var ul = el('ul', 'motivos');
      a.vd.motivos.forEach(function (m) {
        var li = el('li', 'motivo motivo-' + m.nivel);
        li.appendChild(el('strong', 'motivo-titulo', m.titulo));
        li.appendChild(el('span', 'motivo-texto', m.texto));
        li.appendChild(el('span', 'motivo-conserto', 'O que fazer: ' + m.conserto));
        ul.appendChild(li);
      });
      art.appendChild(ul);
    } else art.appendChild(el('p', 'sem-motivos', 'Nada a corrigir: banda cheia, pouco ruído, sem estouro, sem eco e com entonação de fala natural.'));

    var acoes = el('div', 'amostra-acoes');
    var ouvir = el('button', 'tecla tecla-clara'); ouvir.type = 'button'; ouvir.setAttribute('data-acao', 'ouvir'); ouvir.appendChild(icone('i-play')); ouvir.appendChild(el('span', null, 'Ouvir o original'));
    var limpa = el('button', 'tecla tecla-clara'); limpa.type = 'button'; limpa.setAttribute('data-acao', 'limpa'); limpa.appendChild(icone('i-play'));
    if (limpaSeg(a) < 0.5) { limpa.disabled = true; limpa.appendChild(el('span', null, 'Nada limpo para ouvir')); }
    else limpa.appendChild(el('span', null, 'Ouvir a versão limpa'));
    acoes.appendChild(ouvir); acoes.appendChild(limpa);
    if (an.vozFundo && an.vozFundo.length) {
      var lab = el('label', 'chave-corte'), cb = el('input'); cb.type = 'checkbox'; cb.checked = opDa(a).cortarFundo; cb.setAttribute('data-acao', 'fundo');
      lab.appendChild(cb); lab.appendChild(el('span', null, 'Cortar os trechos com outra voz')); acoes.appendChild(lab);
    }
    var grp = el('div', 'decisao'); grp.setAttribute('role', 'group'); grp.setAttribute('aria-label', 'Usar a amostra ' + n2(a.n) + ' no pacote');
    [['auto', 'Automático'], ['usar', 'Usar'], ['nao', 'Não usar']].forEach(function (o) {
      var b = el('button', 'decisao-op', o[1]); b.type = 'button'; b.setAttribute('data-acao', 'decisao'); b.setAttribute('data-valor', o[0]); b.setAttribute('aria-pressed', String(a.decisao === o[0])); grp.appendChild(b);
    });
    acoes.appendChild(grp);
    var rem = el('button', 'tecla tecla-fantasma'); rem.type = 'button'; rem.setAttribute('data-acao', 'remover'); rem.appendChild(icone('i-trash')); rem.appendChild(el('span', null, 'Remover'));
    acoes.appendChild(rem);
    art.appendChild(acoes);
    art.appendChild(el('p', 'decisao-txt', decisaoTexto(a)));
    return art;
  }
  function amostraPorId(id) { for (var i = 0; i < S.amostras.length; i++) if (S.amostras[i].id === id) return S.amostras[i]; return null; }
  function onListaClick(e) {
    var b = e.target.closest('[data-acao]'); if (!b) return;
    var art = b.closest('.amostra'), a = art && amostraPorId(art.getAttribute('data-id')); if (!a) return;
    var acao = b.getAttribute('data-acao');
    if (acao === 'ouvir' || acao === 'limpa') return toca(a, acao, b);
    if (acao === 'decisao') {
      a.decisao = b.getAttribute('data-valor'); salva();
      $$('.decisao-op', art).forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); });
      $('.decisao-txt', art).textContent = decisaoTexto(a);
      atualizaFita(); return;
    }
    if (acao === 'remover') {
      if (!b._armado) { b._armado = setTimeout(function () { b._armado = null; $('span', b).textContent = 'Remover'; }, 4000); $('span', b).textContent = 'Toque de novo para remover'; return; }
      clearTimeout(b._armado);
      if (player.id === a.id) paraPlayer();
      S.amostras = S.amostras.filter(function (x) { return x.id !== a.id; });
      blobsMemoria.delete(a.id); sonsMemoria.delete(a.id);
      dbDel('blobs', a.id); dbDel('sons', a.id); salva();
      renderAmostras(); atualizaFita(); toast('Amostra ' + n2(a.n) + ' removida do banco.');
    }
  }
  function onListaChange(e) {
    var cb = e.target.closest('[data-acao="fundo"]'); if (!cb) return;
    var art = cb.closest('.amostra'), a = amostraPorId(art.getAttribute('data-id')); if (!a) return;
    a.op = a.op || {}; a.op.cortarFundo = cb.checked; salva();
    var novo = cartaoAmostra(a); art.parentNode.replaceChild(novo, art);
    atualizaFita();
  }

  // ───────────────────────── tocar (original ou versão limpa)
  function paraPlayer() {
    if (player.audio) { try { player.audio.pause(); } catch (e) {} player.audio.removeAttribute('src'); }
    if (player.url) URL.revokeObjectURL(player.url);
    if (player.botao) { var s = $('span', player.botao); if (s) s.textContent = player.tipo === 'limpa' ? 'Ouvir a versão limpa' : 'Ouvir o original'; player.botao.classList.remove('tocando'); }
    player = { audio: player.audio, url: null, id: null, tipo: null, botao: null };
  }
  function toca(a, tipo, botao) {
    if (player.id === a.id && player.tipo === tipo) { paraPlayer(); return; }
    paraPlayer();
    var rot = $('span', botao);
    rot.textContent = tipo === 'limpa' ? 'Limpando…' : 'Abrindo…';
    pegaBlob(a.id).then(function (blob) {
      if (!blob) throw new Error('O áudio desta amostra não está mais neste navegador.');
      if (tipo === 'ouvir') return blob;
      return decodifica(blob).then(function (x) {
        return trabalho({ tipo: 'processa', buffer: x.buffer, fs: FS, an: a.an, op: opDa(a) }, [x.buffer]);
      }).then(function (r) { return new Blob([E.wav16(new Int16Array(r.pcm), FS)], { type: 'audio/wav' }); });
    }).then(function (blob) {
      if (!player.audio) { player.audio = new Audio(); player.audio.addEventListener('ended', paraPlayer); }
      player.url = URL.createObjectURL(blob); player.id = a.id; player.tipo = tipo; player.botao = botao;
      player.audio.src = player.url;
      rot.textContent = 'Parar'; botao.classList.add('tocando');
      return player.audio.play();
    }).catch(function (err) {
      rot.textContent = tipo === 'limpa' ? 'Ouvir a versão limpa' : 'Ouvir o original';
      if (err && err.name === 'NotAllowedError') return;
      toast(err.message || 'Não deu para tocar este áudio.', true);
    });
  }

  // ───────────────────────── gravador
  var R = { ctx: null, stream: null, node: null, analyser: null, src: null, blocos: [], amostras: 0, modo: null, raf: 0, inicio: 0, picoAte: 0, timer: 0, aoParar: null };
  var LIMITE_GRAVACAO = E.LIMITE_MIN_ARQUIVO * 60;
  function listaMics() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
    navigator.mediaDevices.enumerateDevices().then(function (devs) {
      var sel = $('#mic-select'), atual = sel.value;
      var mics = devs.filter(function (d) { return d.kind === 'audioinput'; });
      if (!mics.some(function (d) { return d.label; })) return;
      sel.textContent = '';
      mics.forEach(function (d, i) { var o = el('option', null, d.label || 'Microfone ' + (i + 1)); o.value = d.deviceId; sel.appendChild(o); });
      if (atual && mics.some(function (d) { return d.deviceId === atual; })) sel.value = atual;
    }).catch(function () {});
  }
  function abreMic() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return Promise.reject(new Error('Este navegador não grava áudio. Use o Chrome, o Edge ou o Safari atualizados.'));
    var dev = $('#mic-select').value;
    var c = { audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } };
    if (dev) c.audio.deviceId = { exact: dev };
    return navigator.mediaDevices.getUserMedia(c).then(function (stream) {
      var Ctx = window.AudioContext || window.webkitAudioContext, ctx;
      try { ctx = new Ctx({ sampleRate: FS }); } catch (e) { ctx = new Ctx(); }
      R.stream = stream; R.ctx = ctx;
      return ctx.audioWorklet.addModule('gravador-worklet.js').then(function () {
        R.src = ctx.createMediaStreamSource(stream);
        R.analyser = ctx.createAnalyser(); R.analyser.fftSize = 2048; R.analyser.smoothingTimeConstant = 0;
        R.node = new AudioWorkletNode(ctx, 'gravador-pcm', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
        var mudo = ctx.createGain(); mudo.gain.value = 0;
        R.src.connect(R.analyser); R.src.connect(R.node); R.node.connect(mudo); mudo.connect(ctx.destination);
        R.blocos = []; R.amostras = 0;
        R.node.port.onmessage = function (ev) {
          var m = ev.data;
          if (m.pcm && m.pcm.length) { R.blocos.push(m.pcm); R.amostras += m.pcm.length; }
          if (m.final && R.aoParar) { var f = R.aoParar; R.aoParar = null; f(); }
        };
        listaMics();
        return ctx.resume();
      });
    }, function (err) {
      if (err && (err.name === 'NotAllowedError' || err.name === 'SecurityError')) throw new Error('O navegador não deu acesso ao microfone. Libere o microfone para este site (no cadeado da barra de endereço) e tente de novo.');
      if (err && err.name === 'NotFoundError') throw new Error('Nenhum microfone encontrado. Conecte um e tente de novo.');
      if (err && err.name === 'OverconstrainedError') { $('#mic-select').value = ''; throw new Error('Este microfone não está mais disponível. Voltei para o microfone padrão: tente de novo.'); }
      throw new Error('Não deu para abrir o microfone (' + (err && err.name || 'erro') + ').');
    });
  }
  function fechaMic() {
    cancelAnimationFrame(R.raf); clearInterval(R.timer);
    try { if (R.src) R.src.disconnect(); } catch (e) {}
    try { if (R.node) { R.node.port.onmessage = null; R.node.disconnect(); } } catch (e) {}
    if (R.stream) R.stream.getTracks().forEach(function (t) { t.stop(); });
    if (R.ctx) R.ctx.close().catch(function () {});
    R.ctx = R.stream = R.node = R.analyser = R.src = null; R.modo = null;
    $('#vu-nivel').style.width = '0%';
  }
  function paraCaptura() {
    return new Promise(function (res) {
      if (!R.node) return res();
      var feito = false; function fim() { if (feito) return; feito = true; res(); }
      R.aoParar = fim; R.node.port.postMessage('parar'); setTimeout(fim, 600);
    });
  }
  function juntaBlocos() {
    var x = new Float32Array(R.amostras), p = 0;
    R.blocos.forEach(function (b) { x.set(b, p); p += b.length; });
    return x;
  }
  function reamostra(x, de) {
    if (de === FS) return Promise.resolve(x);
    var n = Math.round(x.length * FS / de), Ctx = window.OfflineAudioContext || window.webkitOfflineAudioContext, oc = new Ctx(1, n, FS);
    var buf = oc.createBuffer(1, x.length, de); buf.getChannelData(0).set(x);
    var s = oc.createBufferSource(); s.buffer = buf; s.connect(oc.destination); s.start();
    return oc.startRendering().then(function (r) { return r.getChannelData(0).slice(); });
  }
  // sonograma ao vivo + VU
  function desenhaVivo() {
    var cv = $('#sonograma-vivo'), ctx = cv.getContext('2d'), w = cv.width, h = cv.height;
    var nf = R.analyser.frequencyBinCount, fd = new Float32Array(nf), td = new Float32Array(R.analyser.fftSize);
    var hzBin = R.ctx.sampleRate / R.analyser.fftSize, fMax = 16000, col = 3;
    function quadro() {
      if (!R.analyser) return;
      R.analyser.getFloatFrequencyData(fd); R.analyser.getFloatTimeDomainData(td);
      ctx.drawImage(cv, col, 0, w - col, h, 0, 0, w - col, h);
      for (var y = 0; y < h; y++) {
        var f = (1 - (y + 0.5) / h) * fMax, k = Math.min(nf - 1, Math.round(f / hzBin));
        var v = E.clamp((fd[k] + 100) / 70, 0, 1), c = RAMPA[Math.round(v * 255)];
        ctx.fillStyle = 'rgb(' + c[0] + ',' + c[1] + ',' + c[2] + ')'; ctx.fillRect(w - col, y, col, 1);
      }
      var s = 0, pk = 0;
      for (var i = 0; i < td.length; i++) { var a = td[i] < 0 ? -td[i] : td[i]; s += td[i] * td[i]; if (a > pk) pk = a; }
      var rmsDb = E.db(Math.sqrt(s / td.length));
      $('#vu-nivel').style.width = (100 * E.clamp((rmsDb + 60) / 60, 0, 1)) + '%';
      var agora = performance.now();
      if (pk >= 0.99) R.picoAte = agora + 1500;
      $('#vu-pico').classList.toggle('aceso', agora < R.picoAte);
      R.raf = requestAnimationFrame(quadro);
    }
    R.raf = requestAnimationFrame(quadro);
  }
  function testaComodo() {
    if (R.modo) return;
    var btn = $('#comodo-btn'), out = $('#comodo-resultado'), rec = $('#rec-btn');
    btn.disabled = true; rec.disabled = true; R.modo = 'comodo'; out.textContent = 'Abrindo o microfone…';
    abreMic().then(function () {
      desenhaVivo();
      out.textContent = 'Silêncio por 3 segundos…';
      return new Promise(function (res) { setTimeout(res, 3200); });
    }).then(paraCaptura).then(function () {
      var x = juntaBlocos(), fs = R.ctx ? R.ctx.sampleRate : FS;
      fechaMic();
      var ini = Math.round(fs * 0.4), q = E.quadros(x.subarray(Math.min(ini, x.length)), fs), v = [];
      for (var i = 0; i < q.n; i++) v.push(q.rmsDb[i]);
      if (!v.length) throw new Error('O microfone não mandou som. Confira se ele está ligado.');
      var ruido = E.mediana(v), txt;
      if (ruido <= -90) txt = 'Silêncio digital (' + E.fmtNum(ruido, 0) + ' dB): o microfone parece mudo ou o sistema está apagando o ruído. Confira o microfone escolhido.';
      else if (ruido <= -60) txt = 'Ruído do cômodo: ' + E.fmtNum(ruido, 0) + ' dB. Ótimo para gravar.';
      else if (ruido <= -50) txt = 'Ruído do cômodo: ' + E.fmtNum(ruido, 0) + ' dB. Bom. Fale a um palmo do microfone.';
      else if (ruido <= -42) txt = 'Ruído do cômodo: ' + E.fmtNum(ruido, 0) + ' dB. Aceitável: fale bem perto do microfone e desligue o que faz barulho.';
      else txt = 'Ruído do cômodo: ' + E.fmtNum(ruido, 0) + ' dB. Alto para clonar: desligue ventilador, ar-condicionado e TV, ou mude de cômodo.';
      out.textContent = txt;
    }).catch(function (err) { fechaMic(); out.textContent = err.message; }).then(function () { btn.disabled = false; rec.disabled = false; });
  }
  function alternaGravacao() {
    if (R.modo === 'gravar') return paraGravacao();
    if (R.modo) return;
    var btn = $('#rec-btn'), st = $('#rec-status');
    btn.disabled = true; R.modo = 'abrindo'; $('#comodo-btn').disabled = true; st.textContent = 'Abrindo o microfone…';
    abreMic().then(function () {
      R.modo = 'gravar'; R.inicio = performance.now(); desenhaVivo();
      btn.disabled = false; btn.classList.add('gravando'); $('#rec-rotulo').textContent = 'Parar e medir';
      $('#comodo-btn').disabled = true; $('#mic-select').disabled = true;
      st.textContent = 'Gravando. Fale de improviso sobre a pergunta abaixo; pausas curtas são bem-vindas.';
      R.timer = setInterval(function () {
        var s = (performance.now() - R.inicio) / 1000;
        $('#rec-tempo').textContent = E.fmtTempo(s);
        if (s >= LIMITE_GRAVACAO) paraGravacao();
      }, 250);
    }).catch(function (err) { fechaMic(); btn.disabled = false; $('#comodo-btn').disabled = false; st.textContent = err.message; });
  }
  function paraGravacao() {
    if (R.modo !== 'gravar') return;
    R.modo = 'parando'; clearInterval(R.timer);
    var btn = $('#rec-btn'), st = $('#rec-status');
    btn.disabled = true; st.textContent = 'Fechando a gravação…';
    var fs = R.ctx ? R.ctx.sampleRate : FS;
    paraCaptura().then(function () {
      var x = juntaBlocos();
      fechaMic();
      btn.classList.remove('gravando'); $('#rec-rotulo').textContent = 'Gravar'; $('#rec-tempo').textContent = '0:00';
      $('#comodo-btn').disabled = false; $('#mic-select').disabled = false;
      if (x.length < fs * 2) throw new Error('A gravação ficou curta demais (menos de 2 segundos).');
      return reamostra(x, fs);
    }).then(function (y) {
      var wav = new Blob([E.wav16(y, FS)], { type: 'audio/wav' }), quando = new Date().toISOString();
      st.textContent = 'Gravação de ' + E.fmtTempo(y.length / FS) + ' guardada. Ela aparece em Amostras com a medição.';
      fila.push({ blob: wav, nome: 'Gravação ' + dataHora(quando), origem: 'gravacao', video: false });
      rodaFila();
    }).catch(function (err) { st.textContent = err.message; }).then(function () { btn.disabled = false; });
  }
  var perguntaIdx = -1;
  function perguntas() { return (S.plano && S.plano.perguntas && S.plano.perguntas.length) ? S.plano.perguntas : PERGUNTAS; }
  function frases() { return (S.plano && S.plano.frasesSotaque && S.plano.frasesSotaque.length) ? S.plano.frasesSotaque : FRASES; }
  function proximaPergunta() {
    var l = perguntas(); perguntaIdx = (perguntaIdx + 1 + Math.floor(Math.random() * Math.max(1, l.length - 1))) % l.length;
    $('#pergunta').textContent = l[perguntaIdx];
  }
  function renderFrases() { var ul = $('#frases-lista'); ul.textContent = ''; frases().forEach(function (f) { ul.appendChild(el('li', null, f)); }); }

  // ───────────────────────── plano com IA
  function temChave() { return !!(window.ApiKeyManager && ApiKeyManager.hasKey()); }
  function cliente() {
    var active = ApiKeyManager.getActiveKey();
    return IA.makeOpenRouter({
      key: active.key, referer: location.origin, title: 'Banco de Voz IA - Maestros da IA', timeoutMs: 170000,
      limiter: function (fn) {
        return RateLimiter.executeWithLimit('openrouter', fn).then(function (r) {
          if (r === null) throw Object.assign(new Error('Muitas chamadas em pouco tempo. Espere um minuto e tente de novo.'), { fatal: true });
          return r;
        });
      }
    });
  }
  function pedeChave(motivo) { toast(motivo || 'O plano usa IA: cole a sua chave da OpenRouter em "Chave e modelo".', true); var b = $('#manage-keys-btn'); if (b) b.click(); }
  function atualizaChip() {
    var lab = $('#key-chip-label'); if (lab) lab.textContent = temChave() ? ApiKeyManager.modelName(ApiKeyManager.getModel()) : 'Sem chave · colocar';
    var pm = $('#plano-modelo'); if (pm) pm.textContent = temChave() ? ApiKeyManager.modelName(ApiKeyManager.getModel()) : 'sem chave';
  }
  function resumoParaIA() {
    var usadas = amostrasUsadas(), c = contas(), probs = {};
    S.amostras.forEach(function (a) { a.vd.motivos.forEach(function (m) { if (m.nivel > 0) probs[m.tipo] = (probs[m.tipo] || 0) + 1; }); });
    var base = usadas.length ? usadas : S.amostras;
    function med(f) { var v = base.map(f).filter(function (x) { return x != null && isFinite(x); }); return v.length ? E.arred(E.mediana(v), 1) : null; }
    var classes = {}; base.forEach(function (a) { var k = a.an.entonacao.classe; classes[k] = (classes[k] || 0) + 1; });
    return {
      aproveitavelSeg: c.total,
      aptas: S.amostras.filter(function (a) { return a.vd.nivel === 'apta'; }).length,
      ressalvas: S.amostras.filter(function (a) { return a.vd.nivel === 'ressalva'; }).length,
      descartadas: S.amostras.filter(function (a) { return a.vd.nivel === 'descartar'; }).length,
      problemas: probs, bandaKhz: med(function (a) { return a.an.bandaKhz; }), snrDb: med(function (a) { return a.an.snrDb; }), eco: med(function (a) { return a.an.eco; }),
      entonacao: base.length ? { classes: classes, desvio_semitons: med(function (a) { return a.an.entonacao.desvioSt || null; }) } : null,
      f0: med(function (a) { return a.an.entonacao.f0 || null; })
    };
  }
  function lePlanoForm() {
    S.respostas = { uso: $('#pl-uso').value.trim(), nicho: $('#pl-nicho').value.trim(), sotaque: $('#pl-sotaque').value.trim(), estilo: $('#pl-estilo').value, onde: $('#pl-onde').value.trim() };
  }
  function gerarPlano(e) {
    e.preventDefault(); lePlanoForm(); salva();
    if (!temChave()) return pedeChave();
    var btn = $('#plano-btn'), st = $('#plano-status'), parar = $('#plano-parar');
    btn.disabled = true; parar.hidden = false; st.className = 'plano-status'; st.textContent = 'Escrevendo o plano…';
    ctrlIA = new AbortController();
    var modelo = ApiKeyManager.getModel(), cli = cliente(), t0 = Date.now();
    cli.chatJSON({ model: modelo, messages: IA.planoMessages({ plataforma: plat(), resumo: resumoParaIA(), respostas: S.respostas }), reasoning: 'low', maxTokens: 8000, signal: ctrlIA.signal,
      onWait: function (ms) { st.textContent = 'O modelo está no limite de uso. Tentando de novo em ' + Math.round(ms / 1000) + ' s…'; } })
      .then(function (r) {
        var p = IA.normalizaPlano(r.obj);
        if (!p) throw new Error('O modelo devolveu um plano vazio. Tente de novo ou escolha outro modelo.');
        S.plano = p; S.planoEm = new Date().toISOString(); salva();
        renderPlano(); renderFrases(); perguntaIdx = -1; proximaPergunta();
        var custo = r.custo ? ' · custo US$ ' + E.fmtNum(r.custo, 4) : (/:free$/.test(modelo) ? ' · custo US$ 0 (modelo grátis)' : '');
        st.className = 'plano-status ok'; st.textContent = 'Plano pronto em ' + Math.round((Date.now() - t0) / 1000) + ' s' + custo + '. As perguntas e as frases dele já estão na aba Gravar.';
      })
      .catch(function (err) {
        st.className = 'plano-status erro';
        st.textContent = err && err.aborted ? 'Parado. Nada foi perdido.' : (err.message || 'Não deu para gerar o plano.');
        if (err && err.fatal && /chave/i.test(err.message)) pedeChave(err.message);
      })
      .then(function () { btn.disabled = false; parar.hidden = true; ctrlIA = null; });
  }
  function renderPlano() {
    var box = $('#plano-saida'); box.textContent = '';
    box.appendChild(el('p', 'kicker', 'Protocolo'));
    var p = S.plano;
    if (!p) { box.appendChild(el('p', 'vazio-plano', 'O plano aparece aqui: o diagnóstico, as sessões, as perguntas do seu nicho para falar de improviso, as frases para o seu sotaque e o texto para testar o clone pronto.')); return; }
    box.appendChild(el('h2', null, 'Plano para ' + plat().nome + ' · ' + plat().modo));
    if (S.planoEm) box.appendChild(el('p', 'hint', 'Gerado em ' + dataHora(S.planoEm) + '. Vai junto no pacote.'));
    if (p.diagnostico) { box.appendChild(el('h3', 'plano-h', 'Diagnóstico')); box.appendChild(el('p', 'plano-diag', p.diagnostico)); }
    if (p.sessoes.length) {
      box.appendChild(el('h3', 'plano-h', 'Sessões'));
      var ol = el('ol', 'plano-sessoes');
      p.sessoes.forEach(function (s) {
        var li = el('li'); li.appendChild(el('strong', null, s.titulo + (s.minutos ? ' · ' + s.minutos + ' min' : '')));
        if (s.onde) li.appendChild(el('span', 'plano-onde', 'Onde: ' + s.onde));
        if (s.como) li.appendChild(el('span', 'plano-como', s.como));
        ol.appendChild(li);
      });
      box.appendChild(ol);
    }
    if (p.perguntas.length) { box.appendChild(el('h3', 'plano-h', 'Para falar de improviso')); var u1 = el('ul', 'plano-lista'); p.perguntas.forEach(function (q) { u1.appendChild(el('li', null, q)); }); box.appendChild(u1); }
    if (p.frasesSotaque.length) { box.appendChild(el('h3', 'plano-h', 'Frases para o sotaque')); var u2 = el('ul', 'plano-lista'); p.frasesSotaque.forEach(function (q) { u2.appendChild(el('li', null, q)); }); box.appendChild(u2); }
    if (p.testeDoClone) {
      box.appendChild(el('h3', 'plano-h', 'Texto para testar o clone'));
      box.appendChild(el('blockquote', 'plano-teste', p.testeDoClone));
      var cp = el('button', 'tecla tecla-clara', 'Copiar o texto'); cp.type = 'button';
      cp.addEventListener('click', function () { (navigator.clipboard ? navigator.clipboard.writeText(p.testeDoClone) : Promise.reject()).then(function () { toast('Texto copiado.'); }, function () { toast('Não deu para copiar aqui; selecione o texto e copie.', true); }); });
      box.appendChild(cp);
    }
  }

  // ───────────────────────── pacote
  // A built pack belongs to what went into it: platform, format, the samples in use with their cuts, and the plan.
  // When any of these changes, the old link would hand over a pack that no longer matches the screen (COR-129).
  var assinaturaPronta = null;
  function assinaturaPacote() {
    return [S.plataforma, S.formato, S.plano ? 1 : 0].concat(amostrasUsadas().map(function (a) { return a.id + ':' + opDa(a).cortarFundo; })).join('|');
  }
  function invalidaPacote() {
    if (!urlZip || assinaturaPacote() === assinaturaPronta) return;
    URL.revokeObjectURL(urlZip); urlZip = null; assinaturaPronta = null;
    var pronto = $('#pacote-pronto'); pronto.hidden = true; pronto.textContent = '';
    $('#montagem-barra').hidden = true;
    $('#montagem-status').textContent = 'A plataforma, o formato ou as amostras mudaram depois que o pacote ficou pronto. Monte de novo para baixar o pacote certo.';
  }
  function renderPacote() {
    var p = plat(), usadas = amostrasUsadas(), c = contas(), lista = $('#pacote-lista');
    if (!lista) return;
    invalidaPacote();
    $('#pacote-titulo').textContent = 'O que vai no pacote para ' + p.nome;
    lista.textContent = '';
    var acum = 0, cap = p.capSeg || Infinity, entram = 0, teto = 0;
    usadas.forEach(function (a) {
      var s = limpaSeg(a), cabe = Math.max(0, Math.min(s, cap - acum)); acum += cabe;
      if (cabe > 0) entram++; else teto++;
      var li = el('li', 'pacote-item' + (cabe <= 0 ? ' fora' : ''));
      li.appendChild(el('span', 'pacote-n', 'Amostra ' + n2(a.n)));
      li.appendChild(el('span', 'pacote-origem', rotuloOrigem(a)));
      li.appendChild(el('span', 'carimbo-mini carimbo-' + a.vd.nivel, E.NIVEIS[a.vd.nivel].rotulo));
      li.appendChild(el('span', 'pacote-tempo', cabe <= 0 ? 'fica de fora (teto)' : cabe < s - 0.5 ? E.fmtTempo(cabe) + ' de ' + E.fmtTempo(s) : E.fmtTempo(s)));
      lista.appendChild(li);
    });
    // Counts what really goes in: a sample past the platform's ceiling is out too (it used to be counted as in).
    var descartadas = S.amostras.length - usadas.length, foraTxt = [];
    var txt = entram ? E.fmtTempo(c.total) + ' de áudio limpo, de ' + entram + (entram === 1 ? ' amostra' : ' amostras') + ', começando pelas aptas.' : 'Nenhuma amostra vai no pacote ainda.';
    if (descartadas) foraTxt.push(descartadas + (descartadas === 1 ? ' descartada ou marcada para não usar' : ' descartadas ou marcadas para não usar'));
    if (teto) foraTxt.push(teto + (teto === 1 ? ' passa' : ' passam') + ' do teto de ' + E.fmtTempo(p.capSeg) + ' da plataforma');
    if (foraTxt.length) txt += ' Ficam de fora: ' + foraTxt.join('; ') + '.';
    var est = estimativaArquivos(c.total);
    if (entram) txt += est === 1 ? ' Será 1 arquivo (até ' + E.fmtTempo(p.arquivoSeg) + ').' : ' Serão cerca de ' + est + ' arquivos (até ' + E.fmtTempo(p.arquivoSeg) + ' cada).';
    if (c.total < p.minSeg - 0.5 && usadas.length) txt += ' Atenção: abaixo do mínimo da plataforma (' + E.fmtTempo(p.minSeg) + ').';
    $('#pacote-resumo').textContent = txt;
    $('#montar-btn').disabled = !usadas.length;
    // guia
    $('#guia-titulo').textContent = 'Na ' + p.nome + ' · ' + p.modo;
    var ol = $('#guia-passos'); ol.textContent = ''; (GUIAS[p.id] || []).forEach(function (g) { ol.appendChild(el('li', null, g)); });
    var ul = $('#guia-regras'); ul.textContent = ''; p.regras.forEach(function (g) { ul.appendChild(el('li', null, g)); });
    fonte($('#guia-fonte'), p);
  }
  // Same rules as the packer: files close at a pause before the limit (~93% of it), a leftover shorter than the
  // platform's per-file minimum is dropped, and never more files than the platform takes.
  function estimativaArquivos(total) {
    var p = plat(); if (!(total > 0)) return 0;
    var porArquivo = p.arquivoSeg * 0.93, n = Math.max(1, Math.ceil(total / porArquivo));
    if (n > 1 && total - (n - 1) * porArquivo < (p.minArquivoSeg || 0)) n--;
    return p.maxArquivos ? Math.min(n, p.maxArquivos) : n;
  }
  function fonte(no, p) {
    no.textContent = '';
    if (!p.fonte) { no.textContent = 'Sem regra oficial para conferir: confira na sua plataforma.'; return; }
    no.appendChild(document.createTextNode('Fonte: '));
    var a = el('a', null, 'documentação da ' + p.nome); a.href = p.fonte; a.target = '_blank'; a.rel = 'noopener noreferrer';
    no.appendChild(a); no.appendChild(document.createTextNode(', conferida em ' + E.CONFERIDO_EM.split('-').reverse().join('/') + '.'));
  }
  function leiaMe(p, arquivos, desc) {
    var L = [];
    L.push('BANCO DE VOZ — ' + (S.nomeVoz || 'minha voz'));
    L.push('Montado em ' + hoje() + ' pelo Banco de Voz IA (Comunidade Maestros da IA) para: ' + p.nome + ' · ' + p.modo + '.');
    L.push('');
    L.push('O QUE TEM AQUI');
    L.push('- audios/: ' + arquivos.length + (arquivos.length === 1 ? ' arquivo' : ' arquivos') + ' (' + (S.formato === 'mp3' ? 'MP3 192 kbps' : 'WAV 16 bits') + ', 44,1 kHz, mono), ' + E.fmtTempo(arquivos.reduce(function (s, f) { return s + f.seg; }, 0)) + ' de fala limpa.');
    arquivos.forEach(function (f) { L.push('    ' + f.caminho.replace(/^audios\//, '') + ' · ' + E.fmtTempo(f.seg) + ' · ' + mb(f.tamanho)); });
    L.push('- laudo.html: a medição de cada amostra, com o sonograma.');
    if (S.plano) L.push('- plano-de-gravacao.txt: o plano com IA, com o texto para testar o clone.');
    if (desc > 0.5) L.push('- Ficou de fora uma sobra de ' + E.fmtTempo(desc) + ', curta demais para virar arquivo.');
    L.push('');
    L.push('COMO ENVIAR');
    (GUIAS[p.id] || []).forEach(function (g, i) { L.push((i + 1) + '. ' + g); });
    L.push('');
    L.push('O QUE A PLATAFORMA PEDE');
    L.push(p.resumo);
    p.regras.forEach(function (r) { L.push('- ' + r); });
    if (p.fonte) L.push('Fonte: ' + p.fonte + ' (conferida em ' + E.CONFERIDO_EM.split('-').reverse().join('/') + ').');
    L.push('');
    L.push('A LIMPEZA FEITA');
    L.push('- Corte do começo e do fim sem fala, dos instantes estourados e dos trechos com outra voz (quando marcado).');
    L.push('- Pausas longas encurtadas para meio segundo; ronco grave (abaixo de 70 Hz) retirado.');
    L.push('- Volume da fala em -20 dB RMS, com pico até -4 dB (limitador suave).');
    L.push('');
    L.push('Use só a sua voz ou a de quem autorizou por escrito.');
    return L.join('\r\n') + '\r\n';
  }
  function laudoHTML(p, usadas) {
    var esc = E.escapeHTML, h = [];
    h.push('<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Laudo do banco de voz</title>');
    h.push('<style>body{font:15px/1.5 system-ui,sans-serif;color:#121614;background:#d5dbd3;margin:0;padding:24px}main{max-width:960px;margin:0 auto}h1{font-size:26px;margin:0 0 4px}.sub{color:#3a443d;margin:0 0 20px}.a{background:#f7f7f2;border:1px solid #121614;border-radius:2px;padding:14px 16px;margin:0 0 16px}.a h2{font-size:17px;margin:0 0 6px;text-transform:uppercase;letter-spacing:.06em}.n{font:600 13px/1.4 ui-monospace,monospace;color:#3a443d}img{width:100%;height:auto;border:1px solid #aab3a8;display:block;margin:8px 0}.v{display:inline-block;padding:2px 8px;border:2px solid;font-weight:700;text-transform:uppercase;font-size:12px;letter-spacing:.08em}.apta{color:#1d6b52}.ressalva{color:#7a4a00}.descartar{color:#a8350b}ul{margin:6px 0 0 18px;padding:0}li{margin:0 0 4px}</style></head><body><main>');
    h.push('<h1>Laudo do banco de voz</h1><p class="sub">' + esc(hoje()) + ' · ' + esc(p.nome + ' · ' + p.modo) + ' · Banco de Voz IA (Comunidade Maestros da IA). Tinta escura no sonograma = mais energia; marcas laranja = o que a análise achou.</p>');
    S.amostras.forEach(function (a) {
      var an = a.an, vai = usadas.indexOf(a) >= 0, cv = $('.amostra[data-id="' + a.id + '"] .sono-canvas'), img = '';
      try { if (cv && cv.width > 10) img = cv.toDataURL('image/jpeg', 0.86); } catch (e) { img = ''; }
      h.push('<section class="a"><h2>Amostra ' + n2(a.n) + ' · <span class="v ' + a.vd.nivel + '">' + esc(E.NIVEIS[a.vd.nivel].rotulo) + '</span> ' + (vai ? '· no pacote' : '· fora do pacote') + '</h2>');
      h.push('<p class="n">' + esc(rotuloOrigem(a)) + ' · ' + E.fmtTempo(an.duracao) + ' · aproveitável ' + E.fmtTempo(limpaSeg(a)) + '</p>');
      if (img) h.push('<img alt="Sonograma da amostra ' + n2(a.n) + '" src="' + img + '">');
      h.push('<p class="n">' + LEIT.map(function (L) { return esc(L[0] + ': ' + L[1](an)); }).join(' · ') + '</p>');
      if (a.vd.motivos.length) { h.push('<ul>'); a.vd.motivos.forEach(function (m) { h.push('<li><strong>' + esc(m.titulo) + '.</strong> ' + esc(m.texto) + ' <em>O que fazer: ' + esc(m.conserto) + '</em></li>'); }); h.push('</ul>'); }
      h.push('</section>');
    });
    h.push('</main></body></html>');
    return h.join('\n');
  }
  function montaPacote() {
    var p = plat(), usadas = amostrasUsadas();
    if (!usadas.length) { toast('Nenhuma amostra vai no pacote. Adicione ou grave amostras.', true); return; }
    S.nomeVoz = $('#nome-voz').value.trim(); salva();
    var nome = E.slug(S.nomeVoz || 'minha-voz', 30), formato = S.formato, arquivos = [], fechados = [];
    var btn = $('#montar-btn'), parar = $('#montar-parar'), caixa = $('#montagem'), barra = $('#montagem-barra'), st = $('#montagem-status'), pronto = $('#pacote-pronto');
    btn.disabled = true; parar.hidden = false; caixa.hidden = false; pronto.hidden = true; pararMontagem = false; barra.value = 0; barra.hidden = false;
    if (urlZip) { URL.revokeObjectURL(urlZip); urlZip = null; }
    var assinatura = assinaturaPacote(); assinaturaPronta = null;
    var emp = new E.Empacotador({ fs: FS, limiteSeg: p.arquivoSeg, capSeg: p.capSeg, minArquivoSeg: p.minArquivoSeg, aoFechar: function (a) { fechados.push(a); } });
    function grava(a) {
      var k = arquivos.length + 1, base = 'audios/' + nome + '-' + n2(k);
      if (formato === 'wav') {
        var cab = E.cabecalhoWav(a.amostras, FS), crc = E.crc32(cab), partes = [cab];
        a.partes.forEach(function (q) { var u = new Uint8Array(q.buffer, q.byteOffset, q.byteLength); crc = E.crc32(u, crc); partes.push(u); });
        var blob = new Blob(partes, { type: 'audio/wav' });
        arquivos.push({ caminho: base + '.wav', blob: blob, crc: crc, tamanho: blob.size, seg: a.amostras / FS });
        return Promise.resolve();
      }
      var pcm = new Int16Array(a.amostras), pos = 0;
      a.partes.forEach(function (q) { pcm.set(q, pos); pos += q.length; });
      st.textContent = 'Gerando o MP3 ' + n2(k) + '…';
      return trabalho({ tipo: 'mp3', buffer: pcm.buffer, fs: FS, kbps: 192 }, [pcm.buffer]).then(function (r) {
        var u = new Uint8Array(r.mp3);
        arquivos.push({ caminho: base + '.mp3', blob: new Blob([u], { type: 'audio/mpeg' }), crc: E.crc32(u), tamanho: u.length, seg: a.amostras / FS });
      });
    }
    function esvazia() { if (!fechados.length) return Promise.resolve(); return grava(fechados.shift()).then(esvazia); }
    function passo(i) {
      if (pararMontagem) return Promise.reject(Object.assign(new Error('Parado.'), { parado: true }));
      if (i >= usadas.length || emp.cheio()) return Promise.resolve();
      var a = usadas[i];
      barra.value = Math.round(100 * i / usadas.length);
      st.textContent = 'Limpando a amostra ' + n2(a.n) + ' (' + (i + 1) + ' de ' + usadas.length + ')…';
      return pegaBlob(a.id).then(function (blob) {
        if (!blob) throw new Error('O áudio da amostra ' + n2(a.n) + ' não está mais neste navegador. Adicione o arquivo de novo.');
        return decodifica(blob);
      }).then(function (x) {
        return trabalho({ tipo: 'processa', buffer: x.buffer, fs: FS, an: a.an, op: opDa(a) }, [x.buffer]);
      }).then(function (r) { emp.adiciona(new Int16Array(r.pcm), i); return esvazia(); }).then(function () { return passo(i + 1); });
    }
    passo(0).then(function () {
      var fim = emp.termina();
      return esvazia().then(function () { return fim; });
    }).then(function (fim) {
      if (!arquivos.length) throw new Error('Sobrou pouco áudio limpo para montar um arquivo. Grave mais um pouco.');
      st.textContent = 'Fechando o .zip…'; barra.value = 98;
      var textos = [{ caminho: 'LEIA-ME.txt', dados: leiaMe(p, arquivos, fim.descartadoSeg) }, { caminho: 'laudo.html', dados: laudoHTML(p, usadas) }];
      if (S.plano) textos.push({ caminho: 'plano-de-gravacao.txt', dados: IA.planoTexto(S.plano, p, hoje()) });
      textos.forEach(function (t) { var u = E.utf8(t.dados); arquivos.push({ caminho: t.caminho, blob: new Blob([u]), crc: E.crc32(u), tamanho: u.length, seg: 0, texto: true }); });
      var raiz = 'banco-de-voz-' + nome + '/';
      var cab = E.zipCabecalhos(arquivos.map(function (f) { return { caminho: raiz + f.caminho, tamanho: f.tamanho, crc: f.crc }; }));
      var partes = []; arquivos.forEach(function (f, i) { partes.push(cab.locais[i], f.blob); }); partes.push(cab.final);
      var zipBlob = new Blob(partes, { type: 'application/zip' });
      urlZip = URL.createObjectURL(zipBlob);
      var audios = arquivos.filter(function (f) { return !f.texto; }), seg = audios.reduce(function (s, f) { return s + f.seg; }, 0);
      pronto.textContent = '';
      var link = el('a', 'tecla tecla-grande tecla-baixar'); link.href = urlZip; link.download = 'banco-de-voz-' + nome + '.zip';
      link.appendChild(icone('i-download')); link.appendChild(el('span', null, 'Baixar banco-de-voz-' + nome + '.zip (' + mb(zipBlob.size) + ')'));
      pronto.appendChild(link);
      pronto.appendChild(el('p', 'pronto-txt', audios.length + (audios.length === 1 ? ' arquivo' : ' arquivos') + ' de áudio, ' + E.fmtTempo(seg) + ' de fala limpa, mais o laudo' + (S.plano ? ' e o plano' : '') + '. Abra o LEIA-ME.txt para o passo a passo da ' + p.nome + '.'));
      pronto.hidden = false; barra.value = 100; st.textContent = 'Pacote pronto.';
      assinaturaPronta = assinatura;
      link.focus();
      invalidaPacote(); // something changed while it was being built
    }).catch(function (err) {
      st.textContent = err && err.parado ? 'Montagem parada. Nada foi baixado.' : (err.message || 'Não deu para montar o pacote.');
      if (!(err && err.parado)) toast(st.textContent, true);
    }).then(function () { btn.disabled = !amostrasUsadas().length; parar.hidden = true; });
  }

  // ───────────────────────── plataforma, abas
  function renderPlataformas() {
    var sel = $('#plataforma-select'); sel.textContent = '';
    E.PLATAFORMAS.forEach(function (p) { var o = el('option', null, p.nome + ' · ' + p.modo); o.value = p.id; sel.appendChild(o); });
    sel.value = S.plataforma;
  }
  function renderAlvo() {
    var p = plat();
    $('#alvo-resumo').textContent = p.resumo;
    fonte($('#alvo-fonte'), p);
    atualizaFita();
    if (S.plano) renderPlano();
  }
  function irAba(nome, foco) {
    S.aba = nome; salva();
    $$('.aba').forEach(function (t) { var on = t.getAttribute('data-aba') === nome; t.setAttribute('aria-selected', String(on)); t.tabIndex = on ? 0 : -1; if (on && foco) t.focus(); });
    $$('.painel').forEach(function (p) { p.hidden = p.getAttribute('data-painel') !== nome; });
    if (nome === 'pacote') renderPacote();
    if (nome === 'gravar' && !$('#pergunta').textContent) proximaPergunta();
  }

  // ───────────────────────── apagar dados e sair
  var wipeArmed = 0, AVISO_APAGADO = PREFIXO + 'apagado';
  function apagaTudo() {
    var btn = $('#wipe-btn');
    if (!wipeArmed) { btn.textContent = 'Toque de novo para apagar'; wipeArmed = setTimeout(function () { wipeArmed = 0; btn.textContent = 'Apagar meus dados deste navegador'; }, 4000); return; }
    clearTimeout(wipeArmed); wipeArmed = 0;
    encerraTudo();
    try { Object.keys(localStorage).forEach(function (k) { if (k.indexOf(PREFIXO) === 0 || k === 'maestria_member_session' || k === 'maestria_rate_counts') localStorage.removeItem(k); }); } catch (e) {}
    try { ApiKeyManager.clearAllKeys(); } catch (e) {}
    S = novoEstado(); blobsMemoria.clear(); sonsMemoria.clear();
    dbLimpa().then(function () {
      // Recarregar leva junto a tela e a memória: quem entrar depois, na mesma aba, não vê nada de quem apagou (COR-118).
      try { sessionStorage.setItem(AVISO_APAGADO, '1'); } catch (e) {}
      var lo = $('#logout-btn'); if (lo) lo.click();
      location.reload();
    });
  }
  function encerraTudo() {
    if (ctrlIA) try { ctrlIA.abort(); } catch (e) {}
    pararMontagem = true; paraPlayer();
    if (R.modo) { R.aoParar = null; fechaMic(); var b = $('#rec-btn'); if (b) { b.classList.remove('gravando'); b.disabled = false; } var r = $('#rec-rotulo'); if (r) r.textContent = 'Gravar'; }
  }

  // ───────────────────────── ligações
  function wire() {
    if (wired) return; wired = true;
    renderPlataformas();
    $('#plataforma-select').addEventListener('change', function () { S.plataforma = this.value; salva(); renderAlvo(); });
    $$('.aba').forEach(function (t) {
      t.addEventListener('click', function () { irAba(t.getAttribute('data-aba')); });
      t.addEventListener('keydown', function (e) {
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
        var abas = $$('.aba'), i = abas.indexOf(t), j = (i + (e.key === 'ArrowRight' ? 1 : -1) + abas.length) % abas.length;
        e.preventDefault(); irAba(abas[j].getAttribute('data-aba'), true);
      });
    });
    $$('[data-ir]').forEach(function (b) { b.addEventListener('click', function () { irAba(b.getAttribute('data-ir'), true); }); });
    var dz = $('#dropzone');
    dz.addEventListener('dragover', function (e) { e.preventDefault(); dz.classList.add('is-over'); });
    dz.addEventListener('dragleave', function () { dz.classList.remove('is-over'); });
    dz.addEventListener('drop', function (e) { e.preventDefault(); dz.classList.remove('is-over'); adicionaArquivos(Array.prototype.slice.call((e.dataTransfer && e.dataTransfer.files) || [])); });
    dz.addEventListener('click', function (e) { if (e.target.closest('label, input, button')) return; $('#files-input').click(); });
    dz.addEventListener('keydown', function (e) { if ((e.key === 'Enter' || e.key === ' ') && e.target === dz) { e.preventDefault(); $('#files-input').click(); } });
    $('#files-input').addEventListener('change', function (e) { adicionaArquivos(Array.prototype.slice.call(e.target.files || [])); e.target.value = ''; });
    $('#recusados-fechar').addEventListener('click', function () { $('#recusados-lista').textContent = ''; $('#recusados').hidden = true; $('#dropzone').focus(); });
    $('#lista-amostras').addEventListener('click', onListaClick);
    $('#lista-amostras').addEventListener('change', onListaChange);
    $('#comodo-btn').addEventListener('click', testaComodo);
    $('#rec-btn').addEventListener('click', alternaGravacao);
    $('#outra-pergunta').addEventListener('click', proximaPergunta);
    $('#plano-form').addEventListener('submit', gerarPlano);
    $('#plano-parar').addEventListener('click', function () { if (ctrlIA) ctrlIA.abort(); });
    $('#plano-trocar').addEventListener('click', function () { $('#manage-keys-btn').click(); });
    ['#pl-uso', '#pl-nicho', '#pl-sotaque', '#pl-estilo', '#pl-onde'].forEach(function (s) { $(s).addEventListener('change', function () { lePlanoForm(); salva(); }); });
    $$('input[name="formato"]').forEach(function (r) { r.addEventListener('change', function () { if (r.checked) { S.formato = r.value; salva(); invalidaPacote(); } }); });
    $('#nome-voz').addEventListener('change', function () { S.nomeVoz = this.value.trim(); salva(); });
    $('#montar-btn').addEventListener('click', montaPacote);
    $('#montar-parar').addEventListener('click', function () { pararMontagem = true; });
    $('#wipe-btn').addEventListener('click', apagaTudo);
    document.addEventListener('bancovoz:keys-changed', atualizaChip);
    document.addEventListener('bancovoz:model-changed', atualizaChip);
    var km = $('#key-modal');
    if (km && window.MutationObserver) new MutationObserver(function () { if (km.hidden) atualizaChip(); }).observe(km, { attributes: true, attributeFilter: ['hidden'] });
    if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) navigator.mediaDevices.addEventListener('devicechange', listaMics);
    listaMics();
    dbGet('kv', 'estado').then(function (saved) {
      if (saved && Array.isArray(saved.amostras)) S = Object.assign(novoEstado(), saved, { respostas: Object.assign(novoEstado().respostas, saved.respostas || {}) });
      if (!E.PLATAFORMAS.some(function (p) { return p.id === S.plataforma; })) S.plataforma = 'eleven-ivc';
      $('#plataforma-select').value = S.plataforma;
      $('#pl-uso').value = S.respostas.uso; $('#pl-nicho').value = S.respostas.nicho; $('#pl-sotaque').value = S.respostas.sotaque; $('#pl-estilo').value = S.respostas.estilo || 'conversa'; $('#pl-onde').value = S.respostas.onde;
      $$('input[name="formato"]').forEach(function (r) { r.checked = r.value === S.formato; });
      $('#nome-voz').value = S.nomeVoz || '';
      renderAmostras(); renderAlvo(); renderPlano(); renderFrases(); atualizaChip();
      irAba(S.aba || 'amostras');
    });
  }

  // Sair: o login não tem senha, então os campos do formulário saem junto (COR-062); o microfone e a IA param.
  document.addEventListener('click', function (e) {
    var t = e.target && e.target.closest ? e.target.closest('#logout-btn') : null;
    if (!t) return;
    encerraTudo();
    ['#gate-email', '#gate-phone'].forEach(function (s) { var i = $(s); if (i) i.value = ''; });
    var ge = $('#gate-error'); if (ge) { ge.textContent = ''; ge.style.display = 'none'; }
    var rl = $('#recusados-lista'); if (rl) { rl.textContent = ''; $('#recusados').hidden = true; }
  }, true);

  // A portaria (decorativa): a agulha grava uma impressão vocal de exemplo.
  function portaria() {
    var box = $('.drum-print'); if (!box) return;
    var r = 7, col = 64;
    for (var i = 0; i < col; i++) {
      var c = el('span', 'traco');
      r = (r * 9301 + 49297) % 233280;
      var silaba = Math.sin(i / 3.1) > -0.35, alt = silaba ? 28 + (r % 52) : 4 + (r % 8);
      c.style.height = alt + '%';
      box.appendChild(c);
    }
  }

  // Liga quando a tela do app aparece, por qualquer caminho (COR-008/COR-044).
  function quandoApp() { var app = $('#app-screen'); if (app && app.classList.contains('active')) wire(); }
  window.addEventListener('maestria:app-ready', wire);
  document.addEventListener('DOMContentLoaded', function () {
    portaria();
    try { if (sessionStorage.getItem(AVISO_APAGADO)) { sessionStorage.removeItem(AVISO_APAGADO); toast('Tudo apagado deste navegador: áudios, gravações, chave e sessão.'); } } catch (e) {}
    quandoApp();
    var app = $('#app-screen');
    if (app && window.MutationObserver) new MutationObserver(quandoApp).observe(app, { attributes: true, attributeFilter: ['class'] });
  });
})();
