import { createPinia } from 'pinia'
import { createApp } from 'vue'
import App from './app/App.vue'
import { createAppRouter, normalizeLegacyHash } from './app/router'
import './styles/pixel.css'

normalizeLegacyHash()

createApp(App)
  .use(createPinia())
  .use(createAppRouter())
  .mount('#app')
