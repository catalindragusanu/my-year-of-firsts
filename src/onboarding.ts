export type OnboardingChoice = 'sample' | 'first' | 'blank'

/**
 * First-run screen, shown only when nothing has ever been saved. Every choice is
 * recorded, so an existing board, even an empty one, is never reseeded.
 */
export function renderOnboarding(container: HTMLElement, choose: (choice: OnboardingChoice) => void): void {
  const section = document.createElement('section')
  section.className = 'onboarding'
  section.setAttribute('aria-labelledby', 'onboarding-heading')
  section.innerHTML = `
    <svg class="onboarding-art" viewBox="0 0 240 120" aria-hidden="true">
      <rect x="12" y="22" width="64" height="80" rx="8"/><rect x="88" y="10" width="64" height="92" rx="8"/>
      <rect x="164" y="30" width="64" height="72" rx="8"/><circle cx="120" cy="46" r="14"/>
      <path d="M96 92l18-22 14 14 10-10 14 18z"/></svg>
    <h2 id="onboarding-heading" tabindex="-1">Picture your year of firsts</h2>
    <p>Pin up to six goals with a photo each, then track the milestones that get you there. Everything stays in this browser.</p>
    <div class="onboarding-actions"></div>`
  const actions = section.querySelector('.onboarding-actions')!
  const options: [OnboardingChoice, string, string][] = [
    ['first', 'Add my first goal', 'Choose a photo and a few words.'],
    ['sample', 'Explore a sample board', 'Four example goals you can edit or remove.'],
    ['blank', 'Start with an empty board', 'Add goals whenever you are ready.'],
  ]
  for (const [choice, label, hint] of options) {
    const button = document.createElement('button')
    button.type = 'button'
    button.dataset.choice = choice
    const title = document.createElement('span'); title.className = 'choice-title'; title.textContent = label
    const detail = document.createElement('span'); detail.textContent = hint
    button.append(title, detail)
    if (choice === 'first') button.classList.add('primary')
    button.onclick = () => choose(choice)
    actions.append(button)
  }
  container.replaceChildren(section)
  section.querySelector<HTMLElement>('h2')!.focus()
}
