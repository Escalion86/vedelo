export const sileroVoices = [
  { value: 'xenia', label: 'Ксения' },
  { value: 'eugene', label: 'Евгений' },
  { value: 'aidar', label: 'Айдар' },
  { value: 'baya', label: 'Бая' },
  { value: 'kseniya', label: 'Ксения (второй вариант)' },
]
export const isSileroVoice = (voice) => sileroVoices.some(({ value }) => value === voice)
export const savedSileroVoice = (voice) => isSileroVoice(voice) ? voice : 'xenia'
