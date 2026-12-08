(() => {
  const $ = (id) => document.getElementById(id);
  const bpmInput = $('bpm');
  const roundInput = $('roundMinutes');
  const restInput = $('restSeconds');
  const bpmValue = $('bpmValue');
  const clock = $('clock');
  const phase = $('phase');
  const roundLabel = $('roundLabel');
  const signal = $('signal');
  const beatElements = [...document.querySelectorAll('.beat')];
  const startButton = $('startButton');
  const pauseButton = $('pauseButton');
  const stopButton = $('stopButton');

  const saved = JSON.parse(localStorage.getItem('boxingTrainerSettings') || '{}');
  if (saved.bpm) bpmInput.value = saved.bpm;
  if (saved.roundMinutes !== undefined) roundInput.value = saved.roundMinutes;
  if (saved.restSeconds !== undefined) restInput.value = saved.restSeconds;

  let audioContext = null;
  let state = 'ready'; // ready | running | paused | resting
  let schedulerId = null;
  let uiTimerId = null;
  let nextBeatTime = 0;
  let beatNumber = 0;
  let roundNumber = 1;
  let roundEndTime = 0;
  let restEndTime = 0;
  let remainingRoundMs = 0;
  let remainingRestMs = 0;
  let pausedFrom = null;
  let targetSoundBeat = 1;

  const beatDuration = () => 60 / Number(bpmInput.value);
  const roundDurationMs = () => Number(roundInput.value) * 60_000;
  const restDurationMs = () => Number(restInput.value) * 1000;

  function saveSettings() {
    localStorage.setItem('boxingTrainerSettings', JSON.stringify({
      bpm: Number(bpmInput.value),
      roundMinutes: Number(roundInput.value),
      restSeconds: Number(restInput.value)
    }));
  }
  function updateSettingsLabels() {
    bpmValue.textContent = bpmInput.value;
    saveSettings();
  }
  [bpmInput, roundInput, restInput].forEach(el => {
    el.addEventListener('input', updateSettingsLabels);
    el.addEventListener('change', updateSettingsLabels);
  });
  updateSettingsLabels();

  function ensureAudio() {
    if (!audioContext) {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) throw new Error('이 브라우저는 Web Audio API를 지원하지 않습니다.');
      audioContext = new AudioContextClass();
    }
    if (audioContext.state === 'suspended') return audioContext.resume();
    return Promise.resolve();
  }

  function playBeep(when) {
    const oscillator = audioContext.createOscillator();
    const gain = audioContext.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(880, when);
    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.exponentialRampToValueAtTime(0.22, when + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.105);
    oscillator.connect(gain);
    gain.connect(audioContext.destination);
    oscillator.start(when);
    oscillator.stop(when + 0.11);
  }

  // Web Audio 시간표를 미리 예약해 JS 타이머 지연이 박자에 누적되지 않게 한다.
  function scheduleBeat() {
    const lookAheadSeconds = 0.12;
    while (nextBeatTime < audioContext.currentTime + lookAheadSeconds) {
      beatNumber = (beatNumber % 4) + 1;
      if (beatNumber === 1) targetSoundBeat = Math.floor(Math.random() * 4) + 1;
      const shouldPlay = beatNumber === targetSoundBeat;
      if (shouldPlay) playBeep(nextBeatTime);
      const scheduledAt = nextBeatTime;
      const beat = beatNumber;
      setTimeout(() => {
        if (state !== 'running') return;
        beatElements.forEach((el, i) => {
          el.classList.toggle('active', i === beat - 1);
          el.classList.remove('hit');
        });
        if (shouldPlay) {
          beatElements[beat - 1].classList.add('hit');
          signal.textContent = '공격 신호! 반응하세요';
          signal.classList.add('alert');
        } else {
          signal.textContent = '상대의 움직임을 관찰하세요';
          signal.classList.remove('alert');
        }
      }, Math.max(0, (scheduledAt - audioContext.currentTime) * 1000));
      nextBeatTime += beatDuration();
    }
  }

  function formatTime(ms) {
    const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }

  function renderClock() {
    if (state === 'running') clock.textContent = formatTime(roundEndTime - performance.now());
    else if (state === 'resting') clock.textContent = formatTime(restEndTime - performance.now());
    else if (state === 'paused' && roundDurationMs() > 0) clock.textContent = formatTime(remainingRoundMs);
    else if (state === 'ready') clock.textContent = roundDurationMs() ? formatTime(roundDurationMs()) : '∞';
  }

  function startRound(resume = false) {
    state = 'running';
    phase.textContent = 'ROUND';
    roundLabel.textContent = `ROUND ${roundNumber}`;
    if (!resume) remainingRoundMs = roundDurationMs();
    roundEndTime = remainingRoundMs ? performance.now() + remainingRoundMs : Infinity;
    nextBeatTime = audioContext.currentTime + 0.08;
    startButton.disabled = true;
    pauseButton.disabled = false;
    pauseButton.textContent = '일시정지';
    stopButton.disabled = false;
    signal.textContent = '집중하세요';
    signal.classList.remove('alert');
    schedulerId = setInterval(scheduleBeat, 25);
    uiTimerId = setInterval(tick, 100);
    renderClock();
  }

  function startRest() {
    clearInterval(schedulerId);
    state = 'resting';
    const restMs = restDurationMs();
    if (!restMs) { roundNumber++; startRound(); return; }
    restEndTime = performance.now() + restMs;
    phase.textContent = 'REST';
    signal.textContent = '휴식 시간';
    signal.classList.remove('alert');
    beatElements.forEach(el => el.classList.remove('active', 'hit'));
    renderClock();
  }

  function tick() {
    if (state === 'running') {
      renderClock();
      if (performance.now() >= roundEndTime) {
        if (roundDurationMs() === 0) return;
        startRest();
      }
    } else if (state === 'resting') {
      renderClock();
      if (performance.now() >= restEndTime) {
        roundNumber++;
        startRound();
      }
    }
  }

  async function start() {
    try {
      await ensureAudio();
      if (state === 'paused') {
        if (pausedFrom === 'resting') {
          state = 'resting';
          restEndTime = performance.now() + remainingRestMs;
          phase.textContent = 'REST';
          pauseButton.textContent = '일시정지';
        } else startRound(true);
      } else {
        roundNumber = 1;
        beatNumber = 0;
        startRound();
      }
    } catch (error) {
      signal.textContent = error.message || '오디오를 시작하지 못했습니다.';
    }
  }

  function pause() {
    if (state === 'running') {
      remainingRoundMs = Math.max(0, roundEndTime - performance.now());
      clearInterval(schedulerId);
      pausedFrom = 'running';
      state = 'paused';
      phase.textContent = 'PAUSED';
      pauseButton.textContent = '계속하기';
      signal.textContent = '일시정지';
      renderClock();
    } else if (state === 'resting') {
      remainingRestMs = Math.max(0, restEndTime - performance.now());
      pausedFrom = 'resting';
      state = 'paused';
      phase.textContent = 'PAUSED';
      pauseButton.textContent = '계속하기';
      signal.textContent = '휴식 중 일시정지';
    }
  }

  function stop() {
    clearInterval(schedulerId);
    clearInterval(uiTimerId);
    state = 'ready';
    roundNumber = 1;
    beatNumber = 0;
    phase.textContent = 'READY';
    roundLabel.textContent = 'ROUND 1';
    signal.textContent = '준비되면 시작하세요';
    signal.classList.remove('alert');
    beatElements.forEach((el, i) => {
      el.classList.toggle('active', i === 0);
      el.classList.remove('hit');
    });
    startButton.disabled = false;
    pauseButton.disabled = true;
    pauseButton.textContent = '일시정지';
    stopButton.disabled = true;
    renderClock();
  }

  startButton.addEventListener('click', start);
  pauseButton.addEventListener('click', () => {
    if (state === 'paused') {
      if (pausedFrom === 'resting') {
        state = 'resting';
        restEndTime = performance.now() + remainingRestMs;
        phase.textContent = 'REST';
        pauseButton.textContent = '일시정지';
      } else {
        startRound(true);
      }
    } else pause();
  });
  stopButton.addEventListener('click', stop);

  document.addEventListener('visibilitychange', () => {
    // 모바일 브라우저는 백그라운드에서 타이머/오디오가 제한될 수 있다.
    if (document.hidden && state === 'running') {
      pause();
      signal.textContent = '화면이 비활성화되어 일시정지했습니다.';
    }
  });

  renderClock();
})();