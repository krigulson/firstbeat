import './lib/polyfills'
import { applyInitialEffects } from './lib/effects'
import { installFlexGapShim } from './lib/flex-gap-shim'
import { createApp } from 'vue'
import { createPinia } from 'pinia'
import '@fontsource-variable/inter'
import '@fontsource-variable/space-grotesk'
import './design-system/tokens.css'
import './design-system/global.css'
import App from './App.vue'
import { i18n } from './i18n'
import { createAppRouter } from './router'
import { useIdentityStore } from './stores/identity'

applyInitialEffects()
const app = createApp(App)
const pinia = createPinia()
app.use(pinia)
app.use(i18n)
// Apply the persisted UI language before the first render.
useIdentityStore(pinia)
app.use(createAppRouter())
app.mount('#app')
installFlexGapShim()
