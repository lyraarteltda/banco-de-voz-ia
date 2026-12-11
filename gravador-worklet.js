/**
 * Banco de Voz IA — captura do microfone em PCM (AudioWorklet).
 * Junta os quadros de 128 amostras em blocos de 4096 e manda para a página, que monta o WAV.
 * Sem compressão e sem o processamento do navegador (eco, ruído e ganho automáticos desligados
 * no getUserMedia). Se o microfone vier em estéreo, mistura em mono.
 */
class GravadorPCM extends AudioWorkletProcessor {
  constructor() {
    super();
    this.tam = 4096;
    this.buf = new Float32Array(this.tam);
    this.n = 0;
    this.ativo = true;
    this.port.onmessage = (e) => {
      if (e.data === 'parar') { this.envia(true); this.ativo = false; }
    };
  }
  envia(final) {
    if (this.n || final) {
      const bloco = this.n === this.tam ? this.buf : this.buf.slice(0, this.n);
      this.port.postMessage({ pcm: bloco, final: !!final }, [bloco.buffer]);
      this.buf = new Float32Array(this.tam);
      this.n = 0;
    }
  }
  process(inputs) {
    if (!this.ativo) return false;
    const ent = inputs[0];
    if (ent && ent.length) {
      const a = ent[0], b = ent.length > 1 ? ent[1] : null;
      for (let i = 0; i < a.length; i++) {
        this.buf[this.n++] = b ? (a[i] + b[i]) / 2 : a[i];
        if (this.n === this.tam) this.envia(false);
      }
    }
    return true;
  }
}
registerProcessor('gravador-pcm', GravadorPCM);
