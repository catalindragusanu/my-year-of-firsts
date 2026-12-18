/*
  Optional ambient sound in the gallery (M10): a soft, generated room tone, no files and no
  network. It is off by default. When on, it starts silent and fades in, and it stops at
  once when muted, when you leave the gallery for a page, or when the tab is hidden.
  Browsers allow sound only after a click or key press, so until then it waits silently.
  The state is on <html data-ambient>: off, waiting, playing.
*/
let context: AudioContext | null = null
let gain: GainNode | null = null
let wanted = false
let playing = false

function build(): AudioContext | null {
  if (context) return context
  const Ctor = window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctor) return null
  context = new Ctor()
  // Two seconds of brown noise, looped, through a low-pass filter: a quiet room tone.
  const buffer = context.createBuffer(1, context.sampleRate * 2, context.sampleRate)
  const data = buffer.getChannelData(0)
  let last = 0
  for (let i = 0; i < data.length; i++) { last = (last + .02 * (Math.random() * 2 - 1)) / 1.02; data[i] = last * 3.5 }
  const source = context.createBufferSource()
  source.buffer = buffer; source.loop = true
  const filter = context.createBiquadFilter()
  filter.type = 'lowpass'; filter.frequency.value = 420
  gain = context.createGain()
  gain.gain.value = 0
  source.connect(filter).connect(gain).connect(context.destination)
  source.start()
  return context
}

const mark = (state: 'off' | 'waiting' | 'playing') => { document.documentElement.dataset.ambient = state }

/** Plays when `on` (the setting, in the gallery, tab visible); stops promptly otherwise. */
export function setAmbient(on: boolean): void {
  if (on && wanted && playing && context?.state === 'running') return // already fading in or playing
  if (!on && !wanted) { mark('off'); return } // already stopped
  wanted = on
  if (!on) {
    playing = false
    if (context && gain) {
      gain.gain.cancelScheduledValues(context.currentTime)
      gain.gain.setTargetAtTime(0, context.currentTime, .03)
      const ctx = context
      window.setTimeout(() => { if (!wanted) void ctx.suspend() }, 150)
    }
    mark('off')
    return
  }
  const ctx = build()
  if (!ctx || !gain) { mark('off'); return }
  const start = () => {
    if (!wanted || !gain) { void ctx.suspend(); return } // muted while the browser was resuming
    if (playing) return
    playing = true
    gain.gain.cancelScheduledValues(ctx.currentTime)
    gain.gain.setValueAtTime(0, ctx.currentTime)
    gain.gain.linearRampToValueAtTime(.05, ctx.currentTime + 2.5)
    mark('playing')
  }
  if (ctx.state === 'running') { start(); return }
  mark('waiting')
  void ctx.resume().then(() => { if (ctx.state === 'running') start() }).catch(() => {})
}

/** Browsers start audio only after a gesture: try again on the next click or key press. */
for (const type of ['pointerdown', 'keydown'] as const)
  window.addEventListener(type, () => { if (wanted && context && context.state !== 'running') setAmbient(true) }, { capture: true })
