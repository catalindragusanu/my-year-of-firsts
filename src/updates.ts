/*
  Safer app updates (RI08). A new version installs in the background and waits. A banner
  says it is ready; "Update now" first writes any unsaved work, then asks the waiting
  version to take over and reloads once it has. Until then the open page keeps working.
*/
export type UpdateHost = {
  /** Writes unsaved work and resolves once it is stored. */
  settle: () => Promise<void>
}

/** Set when the person chooses "Update now": only then does a new version reload the page. */
let chosen = false
let reloadingNow = false

function banner(registration: ServiceWorkerRegistration, host: UpdateHost): void {
  if (document.querySelector('.update-banner')) return
  const box = document.createElement('div')
  box.className = 'update-banner'
  box.setAttribute('role', 'region')
  box.setAttribute('aria-label', 'App update')
  const text = document.createElement('p')
  text.textContent = 'A new version of the app is ready. Your work is kept when you update.'
  const now = document.createElement('button')
  now.type = 'button'; now.textContent = 'Update now'
  const later = document.createElement('button')
  later.type = 'button'; later.textContent = 'Later'
  box.append(text, now, later)
  document.body.append(box)
  later.onclick = () => box.remove()
  now.onclick = async () => {
    now.disabled = later.disabled = true
    text.textContent = 'Saving your work, then updating…'
    try { await host.settle() } catch {
      text.textContent = 'Your latest change could not be saved yet, so the update is waiting. Try again in a moment.'
      now.disabled = later.disabled = false
      return
    }
    // The newest waiting version, read now: a later build may have replaced the one first offered.
    const worker = registration.waiting
    if (!worker) { text.textContent = 'The update is no longer waiting. Reload the page to get the latest version.'; now.disabled = later.disabled = false; return }
    chosen = true
    worker.postMessage('skip-waiting')
    window.setTimeout(() => {
      if (reloadingNow) return
      text.textContent = 'The update is taking longer than expected. Try again, or reload the page.'
      now.disabled = later.disabled = false
    }, 10_000)
  }
}

export function watchUpdates(registration: ServiceWorkerRegistration, host: UpdateHost): void {
  let reloading = false
  // The waiting version has taken over because the person chose to update: load it.
  // A first install, which also changes the controller, never reloads the page.
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!chosen || reloading) return
    reloading = reloadingNow = true
    location.reload()
  })
  const offer = () => { if (registration.waiting && navigator.serviceWorker.controller) banner(registration, host) }
  offer()
  registration.addEventListener('updatefound', () => {
    const installing = registration.installing
    installing?.addEventListener('statechange', () => { if (installing.state === 'installed') offer() })
  })
}
