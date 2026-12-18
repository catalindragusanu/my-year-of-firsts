/*
  The assistant dialog (F9): tick what to share, see exactly what will be copied, copy it
  yourself, paste the reply, and review each suggestion before anything is saved.
*/
import type { Goal } from './model'
import { milestonesOf } from './content'
import { applySuggestions, buildPrompt, defaultParts, parseReply, PARTS, TASKS, type AssistTask } from './assistant'

export type AssistantContext = {
  goal: () => Goal
  /** Saves the goal with the suggestions you kept. */
  save: (goal: Goal, message: string) => void
  newId: () => string
}

const APPLY: Record<AssistTask, string> = { steps: 'Add the ticked milestones', next: 'Add and pin as next action', title: 'Use as the title' }

export function showAssistant(ctx: AssistantContext): void {
  const trigger = document.activeElement as HTMLElement | null
  const goal = ctx.goal()
  const dialog = document.createElement('dialog')
  dialog.className = 'assistant-dialog'
  dialog.setAttribute('aria-labelledby', 'assistant-title')
  dialog.innerHTML = `<h2 id="assistant-title">Draft with an assistant</h2>
    <p>The app sends nothing. Copy the text below into an assistant you trust, then paste its reply here. Only what you tick is included; notes and photos never are.</p>
    <fieldset class="assistant-task"><legend>What would help?</legend></fieldset>
    <fieldset class="assistant-parts"><legend>Share with the assistant</legend></fieldset>
    <label for="assistant-prompt">Exactly what will be copied</label>
    <textarea id="assistant-prompt" class="assistant-prompt" readonly rows="7"></textarea>
    <div class="assistant-actions"><button type="button" class="assistant-copy">Copy</button></div>
    <label for="assistant-reply">Paste the reply</label>
    <textarea id="assistant-reply" class="assistant-reply" rows="5"></textarea>
    <div class="assistant-actions"><button type="button" class="assistant-review">Review suggestions</button></div>
    <fieldset class="assistant-suggestions" hidden><legend>Keep which suggestions?</legend><div class="assistant-list"></div></fieldset>
    <p class="assistant-status" role="status"></p>
    <div class="assistant-actions"><button type="button" class="assistant-apply" hidden></button><button type="button" class="assistant-close">Close</button></div>`
  const status = dialog.querySelector<HTMLElement>('.assistant-status')!
  const prompt = dialog.querySelector<HTMLTextAreaElement>('.assistant-prompt')!
  const reply = dialog.querySelector<HTMLTextAreaElement>('.assistant-reply')!
  const replyError = document.createElement('p')
  replyError.id = 'assistant-reply-error'; replyError.className = 'assistant-error'
  reply.after(replyError)
  const suggestions = dialog.querySelector<HTMLFieldSetElement>('.assistant-suggestions')!
  const list = dialog.querySelector<HTMLElement>('.assistant-list')!
  const apply = dialog.querySelector<HTMLButtonElement>('.assistant-apply')!
  let task: AssistTask = 'steps'
  const parts = defaultParts(goal)

  const taskSet = dialog.querySelector('.assistant-task')!
  for (const t of TASKS) {
    const label = document.createElement('label'), radio = document.createElement('input')
    radio.type = 'radio'; radio.name = 'assistant-task'; radio.value = t.id; radio.checked = t.id === task
    radio.onchange = () => { task = t.id; clearReview(); draw(true) }
    label.append(radio, ' ' + t.label)
    taskSet.append(label)
  }
  const partSet = dialog.querySelector('.assistant-parts')!
  if (goal.private) {
    const warn = document.createElement('p')
    warn.className = 'assistant-private'
    warn.textContent = 'This goal is private, so nothing is ticked. Tick only what you are happy to share.'
    partSet.append(warn)
  }
  for (const p of PARTS) {
    const label = document.createElement('label'), box = document.createElement('input')
    box.type = 'checkbox'; box.checked = parts.has(p.id); box.value = p.id
    box.onchange = () => { if (box.checked) parts.add(p.id); else parts.delete(p.id); draw(true) }
    label.append(box, ' ' + p.label)
    partSet.append(label)
  }

  function draw(announce = false) {
    prompt.value = buildPrompt(ctx.goal(), task, parts)
    if (announce) status.textContent = `Text to copy updated: ${parts.size ? `${parts.size} ${parts.size === 1 ? 'part' : 'parts'} shared` : 'no goal details shared'}.`
  }
  function clearReview() {
    suggestions.hidden = true; apply.hidden = true; list.replaceChildren()
  }
  dialog.querySelector<HTMLButtonElement>('.assistant-copy')!.onclick = async () => {
    try { await navigator.clipboard.writeText(prompt.value); status.textContent = 'Copied. Paste it into your assistant, then paste its reply below.' }
    catch { prompt.focus(); prompt.select(); status.textContent = 'Copying is not allowed here: the text is selected, so press Ctrl+C or Cmd+C.' }
  }
  dialog.querySelector<HTMLButtonElement>('.assistant-review')!.onclick = () => {
    clearReview()
    const found = parseReply(reply.value, task)
    if (!found.length) {
      reply.setAttribute('aria-invalid', 'true'); reply.setAttribute('aria-describedby', 'assistant-reply-error')
      replyError.textContent = 'No suggestions found. Paste the reply with one suggestion per line.'
      status.textContent = replyError.textContent; reply.focus(); return
    }
    reply.removeAttribute('aria-invalid'); reply.removeAttribute('aria-describedby'); replyError.textContent = ''
    for (const text of found) {
      const label = document.createElement('label'), box = document.createElement('input')
      box.type = 'checkbox'; box.checked = true; box.value = text
      label.append(box, ' ' + text)
      list.append(label)
    }
    suggestions.hidden = false
    apply.hidden = false
    apply.textContent = APPLY[task]
    status.textContent = `${found.length} ${found.length === 1 ? 'suggestion' : 'suggestions'} to review. Untick any you do not want.`
    list.querySelector('input')?.focus()
  }
  apply.onclick = () => {
    const chosen = Array.from(list.querySelectorAll<HTMLInputElement>('input:checked'), b => b.value)
    if (!chosen.length) { status.textContent = 'Tick at least one suggestion, or close without saving.'; return }
    const before = ctx.goal()
    const next = applySuggestions(before, task, chosen, ctx.newId, Date.now())
    if (next === before) { status.textContent = 'This goal already has the most milestones it can hold.'; return }
    const added = milestonesOf(next).length - milestonesOf(before).length
    ctx.save(next, task === 'title' ? 'Title changed' : task === 'next' ? 'Next action added and pinned' : `${added} ${added === 1 ? 'milestone' : 'milestones'} added`)
    dialog.close()
  }
  dialog.querySelector<HTMLButtonElement>('.assistant-close')!.onclick = () => dialog.close()
  // Saving redraws the goal page, so the button that opened this may be gone: its new copy takes focus.
  dialog.addEventListener('close', () => {
    dialog.remove()
    if (trigger?.isConnected) trigger.focus()
    else document.querySelector<HTMLElement>('.goal-assistant')?.focus()
  }, { once: true })
  document.body.append(dialog)
  draw()
  dialog.showModal()
}
