/*
  Voice notes (RA09) for monthly reflections. Recording starts only when you press Record
  and the browser has your permission; it can be played back and discarded before saving.
  The recording stays on this device. The transcript is typed or edited by you: no speech
  service is used, so no audio ever leaves the device.
*/
import type { VoiceNote } from './model'
import { LIMITS } from './validate'

export type VoiceStore = {
  save: (id: string, blob: Blob) => Promise<void>
  load: (id: string) => Promise<Blob | null>
  remove: (id: string) => Promise<void>
}

/** What the form saves: the note, a new recording still to store, and a recording to delete. */
export type VoiceValue = { note: VoiceNote | null, blob: Blob | null, removed: string | null }

export type VoiceField = { value: () => VoiceValue, reset: (note: VoiceNote | null) => void, stop: () => void }

const AUDIO_TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']
export const recordingSupported = () => typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia
export const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`

function make<K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, text = '', cls = ''): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  if (cls) el.className = cls
  if (text) el.textContent = text
  parent.append(el)
  return el
}

/** Plays a stored recording, or says it is on another device. */
/** Addresses of the players on show, released when the list is drawn again. */
const playerUrls = new Set<string>()
export function releasePlayers(): void {
  for (const url of playerUrls) URL.revokeObjectURL(url)
  playerUrls.clear()
}
export function voicePlayer(parent: HTMLElement, note: VoiceNote, store: VoiceStore, label: string): void {
  const holder = make(parent, 'div', '', 'voice-player')
  void store.load(note.id).then(blob => {
    if (!holder.isConnected) return
    if (!blob) { make(holder, 'p', 'The recording is not on this device. The transcript is kept.', 'voice-missing'); return }
    const audio = make(holder, 'audio')
    audio.controls = true; audio.preload = 'metadata'
    audio.setAttribute('aria-label', label)
    const url = URL.createObjectURL(blob)
    playerUrls.add(url)
    audio.src = url
  }, () => make(holder, 'p', 'The recording could not be read.', 'voice-missing'))
}

export function renderVoiceField(parent: HTMLElement, store: VoiceStore, newId: () => string): VoiceField {
  const box = make(parent, 'fieldset', '', 'voice-note')
  make(box, 'legend', 'Voice note (optional)')
  make(box, 'p', 'Say your reflection out loud. Recording starts only when you press Record, stays on this device and is not in backups. Type what you said below; the app does not transcribe it for you.', 'voice-help')
  const body = make(box, 'div', '', 'voice-body')
  const status = make(box, 'p', '', 'voice-status')
  status.setAttribute('role', 'status')

  let saved: VoiceNote | null = null
  let note: VoiceNote | null = null
  let blob: Blob | null = null
  let url = ''
  let recorder: MediaRecorder | null = null
  let transcript: HTMLTextAreaElement | null = null
  /** Bumped when the form moves to another month, so a recording still stopping is dropped. */
  let generation = 0
  /** Waiting for the microphone: a second press must not open a second one. */
  let starting = false
  const halt = (rec: MediaRecorder | null) => { if (rec && rec.state !== 'inactive') rec.stop() }

  const release = () => { if (url) URL.revokeObjectURL(url); url = '' }
  function draw() {
    body.replaceChildren()
    transcript = null
    if (recorder) {
      const stopButton = make(body, 'button', 'Stop recording', 'voice-stop'); stopButton.type = 'button'
      const timer = make(body, 'span', '0:00', 'voice-timer')
      timer.setAttribute('aria-hidden', 'true')
      stopButton.onclick = () => halt(recorder)
      stopButton.focus()
      return
    }
    if (!note) {
      const record = make(body, 'button', 'Record', 'voice-record'); record.type = 'button'
      if (!recordingSupported()) { record.disabled = true; status.textContent = 'This browser cannot record audio.' }
      record.disabled ||= starting
      record.onclick = () => void start()
      return
    }
    if (blob) {
      const audio = make(body, 'audio'); audio.controls = true
      audio.setAttribute('aria-label', 'Your voice note')
      release(); url = URL.createObjectURL(blob); audio.src = url
    } else voicePlayer(body, note, store, 'Your voice note')
    make(body, 'p', `Length ${clock(note.seconds)}`, 'voice-length')
    const label = make(body, 'label', 'What you said (type or edit)', 'tracker-field')
    transcript = make(label, 'textarea', '', 'voice-transcript')
    transcript.rows = 3; transcript.maxLength = LIMITS.transcript; transcript.value = note.transcript
    transcript.oninput = () => { if (note) note = { ...note, transcript: transcript!.value } }
    const discard = make(body, 'button', 'Discard voice note', 'voice-discard'); discard.type = 'button'
    discard.onclick = () => {
      note = null; blob = null; release()
      draw()
      status.textContent = 'Voice note discarded. Save the reflection to keep this change.'
      body.querySelector<HTMLButtonElement>('button')?.focus()
    }
  }

  async function start() {
    if (starting || recorder) return
    starting = true
    const gen = ++generation
    body.querySelector<HTMLButtonElement>('.voice-record')?.setAttribute('disabled', '')
    status.textContent = 'Asking for the microphone…'
    let stream: MediaStream
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }) } catch {
      starting = false
      draw()
      status.textContent = 'The microphone is not available. Check the browser\'s permission for this site.'
      body.querySelector<HTMLElement>('.voice-record')?.focus()
      return
    }
    starting = false
    const stopTracks = () => stream.getTracks().forEach(t => t.stop())
    // The form moved to another month while the browser asked: nothing is recorded.
    if (gen !== generation || !box.isConnected) { stopTracks(); draw(); return }
    const type = AUDIO_TYPES.find(t => MediaRecorder.isTypeSupported(t))
    let rec: MediaRecorder
    try { rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined) } catch {
      stopTracks(); draw()
      status.textContent = 'This browser could not start recording.'
      return
    }
    const chunks: Blob[] = []
    const began = performance.now()
    let ticker = 0
    rec.ondataavailable = e => { if (e.data.size) chunks.push(e.data) }
    rec.onstop = () => {
      clearInterval(ticker)
      stopTracks()
      if (gen !== generation) return
      // Focus follows only if it was in this form (the time limit can stop a recording while you type elsewhere).
      const here = box.contains(document.activeElement) || document.activeElement === document.body
      recorder = null
      const seconds = Math.min(LIMITS.voiceSeconds, Math.round((performance.now() - began) / 100) / 10)
      if (!chunks.length) { draw(); status.textContent = 'Nothing was recorded. Try again.'; if (here) body.querySelector<HTMLElement>('.voice-record')?.focus(); return }
      blob = new Blob(chunks, { type: (rec.mimeType || type || 'audio/webm').split(';')[0] })
      note = { id: newId(), seconds, transcript: transcript?.value ?? '' }
      draw()
      status.textContent = `Recorded ${clock(seconds)}. Play it back, type what you said, or discard it. Save the reflection to keep it.`
      if (here) transcript?.focus()
    }
    try { rec.start(500) } catch {
      stopTracks(); draw()
      status.textContent = 'This browser could not start recording.'
      return
    }
    recorder = rec
    draw()
    status.textContent = `Recording. Press Stop recording when you are done (at most ${LIMITS.voiceSeconds / 60} minutes).`
    ticker = window.setInterval(() => {
      const seconds = (performance.now() - began) / 1000
      const timer = body.querySelector('.voice-timer')
      if (timer) timer.textContent = clock(seconds)
      if (seconds >= LIMITS.voiceSeconds || !box.isConnected) halt(rec)
    }, 250)
  }

  draw()
  return {
    value: () => ({ note, blob, removed: saved && saved.id !== note?.id ? saved.id : null }),
    reset: next => { generation++; halt(recorder); recorder = null; starting = false; saved = next; note = next; blob = null; release(); status.textContent = ''; draw() },
    stop: () => halt(recorder),
  }
}
