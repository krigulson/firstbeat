/** Per-device UI preferences (remembered in localStorage). */
import { defineStore } from 'pinia'
import { ref, watch } from 'vue'

export type AnswerInputMode = 'type' | 'choose'

const ANSWER_MODE_KEY = 'fb.answerMode'

function loadAnswerMode(): AnswerInputMode {
  try {
    return localStorage.getItem(ANSWER_MODE_KEY) === 'choose' ? 'choose' : 'type'
  } catch {
    return 'type'
  }
}

export const usePreferencesStore = defineStore('preferences', () => {
  /** Answer by typing, or by picking from the multiple-choice options (D-024; same points). */
  const answerMode = ref<AnswerInputMode>(loadAnswerMode())
  watch(answerMode, (mode) => {
    try {
      localStorage.setItem(ANSWER_MODE_KEY, mode)
    } catch {
      // private mode: not remembered
    }
  })
  /** The "Minu järjekord" sheet (opened from the menu or the waiting screen). */
  const queueOpen = ref(false)
  return { answerMode, queueOpen }
})
