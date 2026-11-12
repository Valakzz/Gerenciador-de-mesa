(function () {
  const button = document.getElementById('soundToggle');
  const indicator = document.getElementById('soundStatus');
  const AudioContextConstructor = window.AudioContext || window.webkitAudioContext;
  const handledEvents = new Set();
  let audioContext = null;
  let enabled = false;
  let pendingSounds = [];
  let playing = false;

  function updateIndicator(message) {
    if (indicator) indicator.textContent = message;
    if (button) button.textContent = enabled ? 'Desativar som' : 'Ativar som';
    if (button) button.setAttribute('aria-pressed', String(enabled));
  }

  function playTone() {
    if (!audioContext || audioContext.state !== 'running') {
      throw new Error('O áudio do navegador não está disponível.');
    }
    const oscillator = audioContext.createOscillator();
    const gain = audioContext.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(880, audioContext.currentTime);
    gain.gain.setValueAtTime(0.0001, audioContext.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.18, audioContext.currentTime + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, audioContext.currentTime + 0.22);
    oscillator.connect(gain);
    gain.connect(audioContext.destination);
    oscillator.start();
    oscillator.stop(audioContext.currentTime + 0.23);
  }

  async function processQueue() {
    if (playing || !enabled) return;
    playing = true;
    try {
      while (pendingSounds.length && enabled) {
        pendingSounds.shift();
        playTone();
        await new Promise((resolve) => window.setTimeout(resolve, 500));
      }
    } catch (error) {
      enabled = false;
      pendingSounds = [];
      updateIndicator('Som indisponível; avisos visuais ativos');
      console.warn('Falha ao reproduzir notificação sonora:', error);
    } finally {
      playing = false;
    }
  }

  async function toggle() {
    if (enabled) {
      enabled = false;
      pendingSounds = [];
      updateIndicator('Som desativado');
      return;
    }
    try {
      if (!AudioContextConstructor) throw new Error('Este navegador não oferece suporte a áudio.');
      audioContext ||= new AudioContextConstructor();
      await audioContext.resume();
      enabled = true;
      updateIndicator('Som ativado');
      playTone();
    } catch (error) {
      enabled = false;
      updateIndicator('Som indisponível; avisos visuais ativos');
      console.warn('Não foi possível ativar o som das notificações:', error);
    }
  }

  if (button) button.addEventListener('click', toggle);
  updateIndicator('Som desativado');

  window.restaurantSounds = {
    enqueue(event) {
      if (!enabled || !event?.id || handledEvents.has(String(event.id))) return;
      handledEvents.add(String(event.id));
      if (handledEvents.size > 2000) handledEvents.delete(handledEvents.values().next().value);
      pendingSounds.push(String(event.id));
      processQueue();
    }
  };
})();
