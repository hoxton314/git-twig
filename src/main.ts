import { mount } from 'svelte'
import './app.css'
import App from './App.svelte'
import { locale } from './lib/i18n'

document.addEventListener('contextmenu', (e) => e.preventDefault());

// Screen readers pick the voice, and hyphenation the rules, by this.
locale.subscribe((l) => (document.documentElement.lang = l));

const app = mount(App, {
  target: document.getElementById('app')!,
})

export default app
