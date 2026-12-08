// Alerta sonoro das notificações (garçom e cozinha).
// O som é LIGADO por padrão. Os navegadores só liberam áudio depois de alguma
// interação com a página: o primeiro toque/clique/tecla em qualquer lugar libera o
// som automaticamente (sem botão). Avisos que chegarem antes disso tocam assim que
// o som for liberado. Se a tela tiver um botão soundToggle, ele serve só para silenciar.
(function () {
  const button = document.getElementById('soundToggle');
  const indicator = document.getElementById('soundStatus');
  const AudioContextConstructor = window.AudioContext || window.webkitAudioContext;
  const MUTE_KEY = 'restaurantSoundMuted';
  const MAX_PENDING = 5;
  const handledEvents = new Set();
  let audioContext = null;
  let muted = button ? readMuted() : false; // sem botão de silenciar, o som fica sempre ligado
  let pendingSounds = [];
  let playing = false;
  let played = 0;

  function readMuted() {
    try { return window.localStorage?.getItem(MUTE_KEY) === 'true'; } catch { return false; }
  }

  function saveMuted() {
    try { window.localStorage?.setItem(MUTE_KEY, String(muted)); } catch { /* sem armazenamento */ }
  }

  function isRunning() {
    return audioContext?.state === 'running';
  }

  function updateIndicator() {
    let text;
    if (!AudioContextConstructor) text = 'Som indisponível; avisos visuais ativos';
    else if (muted) text = 'Som silenciado';
    else if (isRunning()) text = 'Som ligado';
    else text = 'Toque na tela para liberar o som';
    if (indicator) {
      indicator.textContent = text;
      indicator.classList?.toggle('sound-blocked', !muted && !isRunning());
    }
    if (button) {
      button.textContent = muted ? 'Ligar som' : 'Silenciar';
      button.setAttribute('aria-pressed', String(!muted && Boolean(AudioContextConstructor)));
    }
  }

  /** Tenta liberar o áudio (funciona sem gesto quando o navegador permite). */
  async function unlock() {
    if (!AudioContextConstructor) {
      updateIndicator();
      return false;
    }
    try {
      audioContext ||= new AudioContextConstructor();
      if (audioContext.state !== 'running') await audioContext.resume();
    } catch (error) {
      console.warn('Não foi possível liberar o áudio:', error);
    }
    updateIndicator();
    if (isRunning()) processQueue();
    return isRunning();
  }

  /** Três bipes fortes em dois tons (som de campainha), bem audível em ambiente barulhento. */
  function playAlert() {
    const context = audioContext;
    const now = context.currentTime + 0.02;
    const output = context.createDynamicsCompressor ? context.createDynamicsCompressor() : null;
    const master = context.createGain();
    master.gain.setValueAtTime(1, now);
    if (output) {
      output.connect(context.destination);
      master.connect(output);
    } else {
      master.connect(context.destination);
    }
    const notes = [1046.5, 1318.5, 1046.5];
    notes.forEach((frequency, index) => {
      const start = now + index * 0.26;
      for (const type of ['square', 'sine']) {
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        oscillator.type = type;
        oscillator.frequency.setValueAtTime(frequency, start);
        const peak = type === 'square' ? 0.35 : 0.9;
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(peak, start + 0.015);
        gain.gain.setValueAtTime(peak, start + 0.16);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.22);
        oscillator.connect(gain);
        gain.connect(master);
        oscillator.start(start);
        oscillator.stop(start + 0.24);
      }
    });
    played += 1;
  }

  async function processQueue() {
    if (playing || muted || !isRunning()) return;
    playing = true;
    try {
      while (pendingSounds.length && !muted && isRunning()) {
        pendingSounds.shift();
        playAlert();
        await new Promise((resolve) => window.setTimeout(resolve, 1100));
      }
    } catch (error) {
      pendingSounds = [];
      console.warn('Falha ao reproduzir notificação sonora:', error);
    } finally {
      playing = false;
      updateIndicator();
    }
  }

  async function toggle() {
    muted = !muted;
    saveMuted();
    if (muted) {
      pendingSounds = [];
      updateIndicator();
      return;
    }
    if (await unlock()) {
      pendingSounds.push('teste');
      processQueue();
    }
  }

  if (button) button.addEventListener('click', toggle);
  // Qualquer interação libera o som (e toca o que estiver aguardando).
  for (const type of ['pointerdown', 'keydown', 'touchstart']) {
    document.addEventListener?.(type, () => { if (!muted && !isRunning()) unlock(); }, { capture: true, passive: true });
  }
  // Ao voltar para a aba, o navegador pode ter suspendido o áudio.
  document.addEventListener?.('visibilitychange', () => {
    if (!muted && document.visibilityState === 'visible') unlock();
  });
  updateIndicator();
  if (!muted) unlock();

  window.restaurantSounds = {
    enqueue(event) {
      if (!event?.id || handledEvents.has(String(event.id))) return;
      handledEvents.add(String(event.id));
      if (handledEvents.size > 2000) handledEvents.delete(handledEvents.values().next().value);
      if (muted || !AudioContextConstructor) return;
      pendingSounds.push(String(event.id));
      if (pendingSounds.length > MAX_PENDING) pendingSounds.splice(0, pendingSounds.length - MAX_PENDING);
      unlock();
    },
    get played() {
      return played;
    }
  };
})();
