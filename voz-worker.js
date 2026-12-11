/**
 * Banco de Voz IA — worker: análise, limpeza e MP3 fora da thread da página.
 * Recebe o áudio já decodificado (Float32 mono, transferido) e devolve as medidas, o veredito,
 * o sonograma, o PCM limpo (Int16) ou o MP3. Não guarda nada entre mensagens.
 */
importScripts('voz-engine.js');
var lameCarregado = false;

self.onmessage = function (ev) {
  var m = ev.data || {}, E = self.VozEngine;
  try {
    if (m.tipo === 'analisa') {
      var x = new Float32Array(m.buffer);
      var an = E.analisa(x, m.fs, function (f) { self.postMessage({ id: m.id, tipo: 'progresso', f: f }); });
      var vd = E.veredito(an);
      var son = E.sonograma(x, m.fs, m.cols || 900, m.rows || 150);
      self.postMessage({ id: m.id, tipo: 'ok', an: an, vd: vd, son: { cols: son.cols, rows: son.rows, fMax: son.fMax, data: son.data.buffer } }, [son.data.buffer]);
    } else if (m.tipo === 'processa') {
      var y = new Float32Array(m.buffer);
      var p = E.processa(y, m.fs, m.an, m.op);
      var pcm = E.paraPCM16(p.audio);
      self.postMessage({ id: m.id, tipo: 'ok', pcm: pcm.buffer, ganhoDb: p.ganhoDb, limiteDb: p.limiteDb, duracao: p.duracao }, [pcm.buffer]);
    } else if (m.tipo === 'mp3') {
      if (!lameCarregado) { importScripts('vendor/lame.min.js'); lameCarregado = true; }
      var src = new Int16Array(m.buffer), enc = new self.lamejs.Mp3Encoder(1, m.fs, m.kbps || 192), partes = [], total = 0, passo = 1152 * 200;
      for (var i = 0; i < src.length; i += 1152) {
        var b = enc.encodeBuffer(src.subarray(i, i + 1152));
        if (b.length) { partes.push(new Uint8Array(b.buffer, b.byteOffset, b.length).slice()); total += b.length; }
        if (i % passo === 0) self.postMessage({ id: m.id, tipo: 'progresso', f: i / src.length });
      }
      var f = enc.flush();
      if (f.length) { partes.push(new Uint8Array(f.buffer, f.byteOffset, f.length).slice()); total += f.length; }
      var out = new Uint8Array(total), pos = 0;
      partes.forEach(function (q) { out.set(q, pos); pos += q.length; });
      self.postMessage({ id: m.id, tipo: 'ok', mp3: out.buffer }, [out.buffer]);
    } else {
      self.postMessage({ id: m.id, tipo: 'erro', msg: 'Pedido desconhecido.' });
    }
  } catch (e) {
    self.postMessage({ id: m.id, tipo: 'erro', msg: String((e && e.message) || e) });
  }
};
