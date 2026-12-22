import { createStore } from 'jotai'

let activeStore = createStore()
export const getActiveStore = () => activeStore
export const activateStore = (next) => { activeStore = next }

// Императивные UI-помощники используют тот же кабинет, что Provider.
// Для асинхронных действий захватывай getActiveStore() ДО await.
const store = {
  get: (...args) => activeStore.get(...args),
  set: (...args) => activeStore.set(...args),
  sub: (...args) => activeStore.sub(...args),
}
export default store
