/**
 * Banco de Voz IA — o plano de gravação com IA (opcional, chave OpenRouter do membro).
 * Para a IA vão SÓ números da análise e as respostas que o membro escreveu no formulário do
 * plano. Nenhum áudio, nenhum nome de arquivo, nenhum e-mail ou telefone.
 * O cliente OpenRouter é o mesmo do cerebro-ia (tempo esgotado pelo nosso relógio, leitura do
 * corpo no mesmo tratamento, espera para os grátis, JSON com escada de conserto, COR-034/035/125/126).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(root);
  else root.VozIA = factory(root);
})(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  function clip(s, n) { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s; }
  // O modelo às vezes devolve a quebra de linha escapada duas vezes ("\\n"): vira texto cru na tela (COR-126).
  function semEscapes(s) { return String(s || '').replace(/\\r\\n|\\[nr]/g, '\n').replace(/\\t/g, ' '); }
  function limpa(v, n) { return clip(semEscapes(String(v == null ? '' : v)).replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim(), n); }
  function stripToObject(s) {
    s = String(s).replace(/```json/gi, '').replace(/```/g, '').trim();
    var a = s.indexOf('{'), b = s.lastIndexOf('}');
    if (a !== -1 && b !== -1 && b > a) s = s.slice(a, b + 1);
    return s;
  }
  function tryParse(s) { try { return JSON.parse(s); } catch (e) { return null; } }
  function balancedObject(s) {
    s = String(s); var start = s.indexOf('{'); if (start === -1) return null;
    var depth = 0, inStr = false, esc = false;
    for (var i = start; i < s.length; i++) {
      var ch = s.charAt(i);
      if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
      if (ch === '"') inStr = true;
      else if (ch === '{' || ch === '[') depth++;
      else if (ch === '}' || ch === ']') { depth--; if (depth === 0) return s.slice(start, i + 1); }
    }
    return null;
  }
  var ASPAS_D = new RegExp('[' + String.fromCharCode(0x201c, 0x201d) + ']', 'g');
  var ASPAS_S = new RegExp('[' + String.fromCharCode(0x2018, 0x2019) + ']', 'g');
  function parseJSONLadder(raw) {
    var s = stripToObject(raw), o = tryParse(s); if (o) return o;
    var b = balancedObject(String(raw).replace(/```json/gi, '').replace(/```/g, ''));
    if (b) { o = tryParse(b); if (o) return o; o = tryParse(b.replace(/,\s*([}\]])/g, '$1')); if (o) return o; }
    var s2 = s.replace(/,\s*([}\]])/g, '$1'); o = tryParse(s2); if (o) return o;
    var s3 = s2.replace(/[\x00-\x1f]+/g, ' '); o = tryParse(s3); if (o) return o;
    var s4 = s3.replace(ASPAS_D, '"').replace(ASPAS_S, "'"); o = tryParse(s4); if (o) return o;
    return null;
  }

  // ───────────────────────── o pedido do plano
  var ESTILOS = {
    conversa: 'conversa descontraída, como quem fala com um amigo',
    professor: 'explicando com calma, como um professor',
    vendas: 'vendendo com energia, como num vídeo de oferta',
    calmo: 'calmo e pausado, como numa meditação ou num audiobook'
  };
  /**
   * dados: { plataforma: {nome, modo, minSeg, alvoSeg}, resumo: {...números...}, respostas: {uso, nicho, sotaque, estilo, onde} }
   * Devolve as mensagens para a OpenRouter. Só números e as respostas do membro (limitadas).
   */
  function planoMessages(dados) {
    var p = dados.plataforma || {}, r = dados.respostas || {}, z = dados.resumo || {};
    var numeros = {
      plataforma: (p.nome || '') + ' · ' + (p.modo || ''),
      minimo_da_plataforma_min: +(((p.minSeg || 0) / 60).toFixed(1)),
      ideal_da_plataforma_min: +(((p.alvoSeg || 0) / 60).toFixed(1)),
      aproveitavel_hoje_min: +(((z.aproveitavelSeg || 0) / 60).toFixed(1)),
      amostras: { aptas: z.aptas || 0, com_ressalva: z.ressalvas || 0, descartadas: z.descartadas || 0 },
      problemas_encontrados: z.problemas || {},
      banda_mediana_khz: z.bandaKhz == null ? null : z.bandaKhz,
      fala_acima_do_ruido_db: z.snrDb == null ? null : z.snrDb,
      eco_do_comodo_s: z.eco == null ? null : z.eco,
      entonacao: z.entonacao || null,
      tom_medio_hz: z.f0 || null
    };
    var sistema = 'Você é um diretor de voz brasileiro que prepara pessoas para clonar a própria voz em plataformas de IA (ElevenLabs, HeyGen, Fish Audio). ' +
      'Você recebe os NÚMEROS da análise das gravações (não o áudio) e as respostas da pessoa. Escreva em português do Brasil, direto, sem jargão técnico, frases curtas. ' +
      'Regras de ouro do treino: fala natural e de improviso (não leitura), uma voz só, cômodo sem eco (cortina, cama, sofá), sem ruído, microfone a um palmo da boca, ' +
      'sempre o mesmo microfone na mesma posição, um estilo de fala por clone, pausas curtas. Não invente números que não recebeu. ' +
      'Responda APENAS com um objeto JSON, sem markdown.';
    var pedido = 'NÚMEROS DA ANÁLISE:\n' + JSON.stringify(numeros) + '\n\n' +
      'RESPOSTAS DA PESSOA:\n' +
      '- Para que vai usar a voz clonada: ' + clip(r.uso || 'não informado', 200) + '\n' +
      '- Nicho ou assunto principal: ' + clip(r.nicho || 'não informado', 160) + '\n' +
      '- De onde é o sotaque: ' + clip(r.sotaque || 'não informado', 120) + '\n' +
      '- Como fala nos vídeos: ' + (ESTILOS[r.estilo] || 'não informado') + '\n' +
      '- Onde vai gravar: ' + clip(r.onde || 'não informado', 160) + '\n\n' +
      'Monte o plano de gravação que falta para chegar ao ideal da plataforma, no formato:\n' +
      '{"diagnostico": "2 ou 3 frases: o que os números mostram e o que mais pesa agora",' +
      ' "sessoes": [{"titulo": "...", "minutos": número, "onde": "...", "como": "1 ou 2 frases práticas"}] (de 2 a 5 sessões, somando o que falta),' +
      ' "perguntas": ["perguntas abertas do nicho dela para falar de improviso", ...] (de 6 a 10),' +
      ' "frases_sotaque": ["frases curtas que puxam os sons típicos do sotaque dela", ...] (de 6 a 10; se o sotaque não foi informado, use frases com R, S, L e nasais variados),' +
      ' "teste_do_clone": "um texto de 60 a 90 palavras, no estilo do uso dela, para testar o clone pronto"}';
    return [{ role: 'system', content: sistema }, { role: 'user', content: pedido }];
  }
  function lista(v, max, n) {
    return (Array.isArray(v) ? v : []).map(function (x) { return limpa(x, n); }).filter(function (x) { return x.length >= 3; }).slice(0, max);
  }
  /** Normaliza o plano devolvido pelo modelo. Devolve null se não houver o mínimo para mostrar. */
  function normalizaPlano(o) {
    if (!o || typeof o !== 'object') return null;
    var sessoes = (Array.isArray(o.sessoes) ? o.sessoes : []).map(function (s) {
      if (!s || typeof s !== 'object') return null;
      var min = Math.round(Number(s.minutos));
      return { titulo: limpa(s.titulo, 80), minutos: isFinite(min) ? Math.max(1, Math.min(240, min)) : null, onde: limpa(s.onde, 160), como: limpa(s.como, 320) };
    }).filter(function (s) { return s && s.titulo; }).slice(0, 6);
    var plano = {
      diagnostico: limpa(o.diagnostico, 700),
      sessoes: sessoes,
      perguntas: lista(o.perguntas, 12, 220),
      frasesSotaque: lista(o.frases_sotaque || o.frasesSotaque, 12, 200),
      testeDoClone: limpa(o.teste_do_clone || o.testeDoClone, 900)
    };
    if (!plano.diagnostico && !plano.sessoes.length && !plano.perguntas.length) return null;
    return plano;
  }
  function planoTexto(plano, plataforma, data) {
    if (!plano) return '';
    var L = [];
    L.push('PLANO DE GRAVAÇÃO — Banco de Voz IA');
    L.push((plataforma ? plataforma.nome + ' · ' + plataforma.modo + ' · ' : '') + (data || ''));
    L.push('');
    if (plano.diagnostico) { L.push('DIAGNÓSTICO'); L.push(plano.diagnostico); L.push(''); }
    if (plano.sessoes.length) {
      L.push('SESSÕES');
      plano.sessoes.forEach(function (s, i) { L.push((i + 1) + '. ' + s.titulo + (s.minutos ? ' (' + s.minutos + ' min)' : '')); if (s.onde) L.push('   Onde: ' + s.onde); if (s.como) L.push('   Como: ' + s.como); });
      L.push('');
    }
    if (plano.perguntas.length) { L.push('PARA FALAR DE IMPROVISO'); plano.perguntas.forEach(function (q) { L.push('- ' + q); }); L.push(''); }
    if (plano.frasesSotaque.length) { L.push('FRASES PARA O SOTAQUE'); plano.frasesSotaque.forEach(function (q) { L.push('- ' + q); }); L.push(''); }
    if (plano.testeDoClone) { L.push('TEXTO PARA TESTAR O CLONE'); L.push(plano.testeDoClone); }
    return L.join('\n') + '\n';
  }

  // ───────────────────────── cliente OpenRouter (igual ao do cerebro-ia)
  var OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
  function abortError() { var e = new Error('Interrompido.'); e.aborted = true; return e; }
  function friendlyError(status, msg, model) {
    if (status === 401) return 'Chave inválida ou sem permissão. Confira a sua chave da OpenRouter.';
    if (status === 402) return 'Créditos insuficientes na sua conta da OpenRouter. Escolha um modelo grátis ou recarregue.';
    if (status === 429) return 'O modelo "' + model + '" está no limite de uso agora. Espere um pouco ou escolha outro modelo.';
    if (status === 404 || /not a valid model|model not found|no endpoints found/i.test(msg)) return 'O modelo "' + model + '" não está disponível na OpenRouter. Escolha outro.';
    if (status === 400 && /context|too long|maximum/i.test(msg)) return 'O pedido ficou grande demais para o modelo "' + model + '". Escolha outro modelo.';
    if (status === 403) return 'A OpenRouter recusou o pedido (' + clip(msg, 120) + ').';
    return 'Erro ' + status + ' da OpenRouter' + (msg ? ': ' + clip(msg, 160) : '.');
  }
  function ehGratis(model) { return /:free$/.test(String(model)); }
  function makeOpenRouter(opts) {
    var fetchImpl = opts.fetch || (typeof fetch !== 'undefined' ? fetch.bind(root) : null);
    var limiter = opts.limiter || function (fn) { return fn(); };
    var stats = { chamadas: 0, custo: 0 };
    var waitScale = opts.waitScale == null ? 1 : opts.waitScale;
    function sleep(ms, signal) {
      return new Promise(function (resolve, reject) {
        var t = setTimeout(resolve, ms * waitScale);
        if (signal) signal.addEventListener('abort', function () { clearTimeout(t); reject(abortError()); }, { once: true });
      });
    }
    function oneCall(req, body) {
      if (req.signal && req.signal.aborted) return Promise.reject(abortError());
      var ctrl = new AbortController(), expirou = false;
      var timer = setTimeout(function () { expirou = true; ctrl.abort(); }, opts.timeoutMs || 170000);
      var onAbort = function () { ctrl.abort(); };
      if (req.signal) req.signal.addEventListener('abort', onAbort);
      var headers = { 'Authorization': 'Bearer ' + opts.key, 'Content-Type': 'application/json' };
      if (opts.referer) headers['HTTP-Referer'] = opts.referer;
      if (opts.title) headers['X-Title'] = opts.title; // só ASCII
      function done() { clearTimeout(timer); if (req.signal) req.signal.removeEventListener('abort', onAbort); }
      return fetchImpl(OPENROUTER_URL, { method: 'POST', headers: headers, body: JSON.stringify(body), signal: ctrl.signal }).then(function (r) {
        return r.text().then(function (txt) { return { r: r, txt: txt }; });
      }).then(function (x) {
        done();
        var r = x.r, txt = x.txt;
        if (!r.ok) {
          var msg = ''; try { var j = JSON.parse(txt); msg = (j.error && (j.error.message || j.error)) || ''; } catch (e) {}
          var err = new Error(friendlyError(r.status, String(msg), body.model));
          err.httpStatus = r.status; err.retryable = (r.status === 429 || r.status >= 500); err.fatal = (r.status === 401 || r.status === 402 || r.status === 404);
          throw err;
        }
        var data = tryParse(txt) || {}, choice = (data.choices && data.choices[0]) || {}, content = (choice.message && choice.message.content) || '', usage = data.usage || {};
        if (data.error) { var e2 = new Error(friendlyError(data.error.code || 500, String(data.error.message || ''), body.model)); e2.retryable = true; throw e2; }
        stats.chamadas += 1;
        if (typeof usage.cost === 'number') stats.custo += usage.cost;
        return { texto: String(content || ''), custo: usage.cost || 0, fim: choice.finish_reason || '' };
      }, function (err) {
        done();
        if (req.signal && req.signal.aborted) throw abortError();
        var tempo = expirou || !!(err && err.name === 'AbortError');
        var e = new Error(tempo
          ? 'O modelo demorou demais para responder (mais de ' + Math.round((opts.timeoutMs || 170000) / 1000) + ' s). Tente de novo ou escolha outro modelo.'
          : 'Falha de rede ao falar com a OpenRouter. Verifique a sua conexão.');
        e.timeout = tempo; e.retryable = !tempo; throw e;
      });
    }
    function chat(req) {
      var body = { model: req.model, messages: req.messages, temperature: req.temperature == null ? 0.4 : req.temperature, max_tokens: req.maxTokens || 16000, usage: { include: true } };
      var isDeepSeek = String(req.model).indexOf('deepseek/') === 0;
      if (req.reasoning && !isDeepSeek && !ehGratis(req.model)) body.reasoning = { effort: req.reasoning }; // COR-034/035
      var attempt = 0, emptyRetried = false;
      function go() {
        return limiter(function () { return oneCall(req, body); }).then(function (res) {
          if (!res.texto.trim() && !emptyRetried) { emptyRetried = true; if (body.reasoning) delete body.reasoning; return go(); } // COR-035
          return res;
        }, function (e) {
          if (e && e.aborted) throw e;
          if (e && e.retryable && attempt < 2) {
            attempt += 1;
            var wait = e.httpStatus === 429 ? (attempt === 1 ? 9000 : 18000) : (attempt === 1 ? 1500 : 4000);
            if (req.onWait) req.onWait(wait, e);
            return sleep(wait, req.signal).then(go);
          }
          throw e;
        });
      }
      return go();
    }
    function chatJSON(req) {
      return chat(req).then(function (res) {
        var obj = parseJSONLadder(res.texto);
        if (obj) return { obj: obj, custo: res.custo };
        var strict = req.messages.concat([
          { role: 'assistant', content: clip(res.texto, 2000) },
          { role: 'user', content: 'Sua resposta anterior NÃO era um JSON válido. Responda novamente APENAS com o objeto JSON pedido, com aspas retas ("), sem markdown, sem comentários, sem texto antes ou depois.' }
        ]);
        return chat(Object.assign({}, req, { messages: strict, temperature: 0.1 })).then(function (res2) {
          var obj2 = parseJSONLadder(res2.texto);
          if (obj2) return { obj: obj2, custo: (res.custo || 0) + (res2.custo || 0) };
          var e = new Error('O modelo não devolveu um plano válido duas vezes seguidas. Tente de novo ou escolha outro modelo.');
          e.badJSON = true; throw e;
        });
      });
    }
    return { chat: chat, chatJSON: chatJSON, stats: stats };
  }

  return {
    ESTILOS: ESTILOS, planoMessages: planoMessages, normalizaPlano: normalizaPlano, planoTexto: planoTexto,
    parseJSONLadder: parseJSONLadder, semEscapes: semEscapes, makeOpenRouter: makeOpenRouter, friendlyError: friendlyError
  };
});
