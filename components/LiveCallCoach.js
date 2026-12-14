'use client'

import { useEffect, useRef, useState } from 'react'
import { useAtomValue } from 'jotai'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import {
  faArrowLeft,
  faLightbulb,
  faMicrophone,
  faStop,
} from '@fortawesome/free-solid-svg-icons'
import { modalsFuncAtom } from '@state/atoms'
import {
  createLiveCallSession,
  MAX_TRANSCRIPT_LENGTH,
  prepareCallDraft,
} from '@helpers/liveCallSession.mjs'
import useSnackbar from '@helpers/useSnackbar'
import AiBadge from './AiBadge'
import AppButton from './AppButton'
import InputWrapper from './InputWrapper'
import NativeSelect from './NativeSelect'
import Notice from './Notice'
import SurfaceCard from './SurfaceCard'
import Textarea from './Textarea'

const DEFAULT_SCRIPT =
  'Помоги принять заявку. Выясни, какая услуга нужна, где и когда. Уточни пожелания и бюджет. Если клиент сомневается, помоги понять причину. В конце договорись о следующем шаге и сроке.'
const INITIAL = { phase: 'setup', transcript: '', tip: '', error: '' }

function readScript(key) {
  try {
    return localStorage.getItem(key) || DEFAULT_SCRIPT
  } catch {
    return DEFAULT_SCRIPT
  }
}

function Transcript({ text }) {
  const box = useRef(null)
  const follow = useRef(true)
  useEffect(() => {
    if (follow.current) box.current.scrollTop = box.current.scrollHeight
  }, [text])

  return (
    <div
      role="region"
      aria-label="Расшифровка"
      tabIndex={0}
      ref={box}
      onScroll={({ currentTarget }) => {
        follow.current =
          currentTarget.scrollHeight -
            currentTarget.scrollTop -
            currentTarget.clientHeight <
          32
      }}
      className="card-meta max-h-[34dvh] overflow-y-auto whitespace-pre-wrap rounded-lg p-1 leading-relaxed [overflow-wrap:anywhere] focus-visible:outline-2"
    >
      {text || 'Здесь появятся первые распознанные фразы.'}
    </div>
  )
}

export default function LiveCallCoach({ ownerId, onClose }) {
  const modals = useAtomValue(modalsFuncAtom)
  const snackbar = useSnackbar()
  const scriptKey = 'vedelo:call-coach:script:v1:' + ownerId
  const [savedScript, setSavedScript] = useState(() => readScript(scriptKey))
  const [script, setScript] = useState(savedScript)
  const [withTab, setWithTab] = useState(false)
  const [shareWithAndroid, setShareWithAndroid] = useState(false)
  const [progress, setProgress] = useState(INITIAL)
  const [drafting, setDrafting] = useState(false)
  const session = useRef(null)
  const draftRequest = useRef(null)
  const { phase, transcript, tip, error, advising, recognizing } = progress
  const active =
    phase === 'starting' || phase === 'listening' || phase === 'finishing'
  const tooLong = transcript.length > MAX_TRANSCRIPT_LENGTH
  const hasTabAudio = Boolean(
    globalThis.navigator?.mediaDevices?.getDisplayMedia
  )

  useEffect(() => {
    const release = () => {
      session.current?.cancel()
      session.current = null
      draftRequest.current?.abort()
      draftRequest.current = null
    }
    const onPageHide = () => {
      release()
      setProgress(INITIAL)
      setDrafting(false)
    }
    window.addEventListener('pagehide', onPageHide)
    return () => {
      release()
      window.removeEventListener('pagehide', onPageHide)
    }
  }, [])

  const saveScript = () => {
    try {
      localStorage.setItem(scriptKey, script)
      setSavedScript(script)
      snackbar.success('Сценарий сохранён в этом браузере')
    } catch {
      snackbar.error('Браузер запретил сохранение сценария')
    }
  }

  const start = () => {
    if (session.current || !script.trim()) return
    session.current = createLiveCallSession({
      ownerId,
      script: script.trim(),
      withTab,
      shareWithAndroid,
      initialText: transcript,
      onChange(next) {
        if (next.phase === 'done' || next.phase === 'setup')
          session.current = null
        setProgress(next)
      },
    })
    session.current.start()
  }

  const discard = (close) => {
    const reset = () => (close ? onClose() : setProgress(INITIAL))
    if (!transcript && (!close || script === savedScript)) return reset()
    modals.confirm({
      title: close ? 'Вернуться к звонкам?' : 'Начать новый разговор?',
      text: [
        transcript && 'Расшифровка этого разговора будет очищена.',
        close && script !== savedScript && 'Изменения сценария будут потеряны.',
      ]
        .filter(Boolean)
        .join(' '),
      onConfirm: reset,
    })
  }

  const openDraft = async () => {
    if (draftRequest.current) return
    const request = new AbortController()
    draftRequest.current = request
    setDrafting(true)
    try {
      const data = await prepareCallDraft(
        ownerId,
        transcript.trim(),
        request.signal
      )
      if (request.signal.aborted) return
      modals.event.create('draft', {
        initialEvent: { ...data.fields, status: 'draft' },
        aiFilledFields: data.aiFilledFields,
        aiWarnings: data.aiWarnings,
        initialClient: data.client,
        initialClientDraft: data.clientDraft,
      })
    } catch (reason) {
      if (!request.signal.aborted) snackbar.error(reason.message)
    } finally {
      if (!request.signal.aborted) {
        draftRequest.current = null
        setDrafting(false)
      }
    }
  }

  return (
    <section
      aria-label="Помощник разговора"
      className="h-full min-h-0 overflow-y-auto px-3 pb-4 tablet:px-4 desktop:px-6 [&_button.ui-btn]:min-h-10"
    >
      <div className="mx-auto flex max-w-3xl flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="card-title text-xl">Помощник разговора</h2>
          {active ? (
            <AppButton
              className="gap-2"
              onClick={() => session.current?.stop()}
            >
              <FontAwesomeIcon icon={faStop} />
              {phase === 'listening' ? 'Остановить' : 'Отменить'}
            </AppButton>
          ) : (
            <AppButton
              variant="ghost"
              className="gap-2"
              disabled={drafting}
              onClick={() => discard(true)}
            >
              <FontAwesomeIcon icon={faArrowLeft} />К звонкам
            </AppButton>
          )}
        </div>

        {error && (
          <Notice tone="error" role="alert">
            {error}
          </Notice>
        )}
        {phase === 'setup' && (
          <SurfaceCard
            className="flex flex-col gap-4"
            paddingClassName="p-4 tablet:p-6"
          >
            <InputWrapper label="Источник звука" fullWidth noMargin>
              <NativeSelect
                aria-label="Источник звука"
                wrapperClassName="w-full min-w-0"
                className="w-full cursor-pointer bg-white text-black"
                value={withTab ? 'tab' : 'mic'}
                onChange={(event) => setWithTab(event.target.value === 'tab')}
              >
                <option value="mic">Микрофон</option>
                {hasTabAudio && (
                  <option value="tab">Микрофон и звук вкладки</option>
                )}
              </NativeSelect>
            </InputWrapper>
            <p className="card-meta -mt-2 text-sm">
              {withTab
                ? 'Выберите вкладку со звонком и включите передачу звука. Для разговора используйте наушники.'
                : 'Если звоните с другого устройства, включите на нём громкую связь и положите его рядом с микрофоном.'}
            </p>
            <label className="flex cursor-pointer items-start gap-3">
              <input
                type="checkbox"
                className="mt-0.5 h-5 w-5 shrink-0 cursor-pointer accent-general"
                checked={shareWithAndroid}
                onChange={(event) => setShareWithAndroid(event.target.checked)}
              />
              <span>Передавать подсказки на Android</span>
            </label>
            {shareWithAndroid && (
              <p className="card-meta -mt-2 text-sm">
                Войдите в «Ведело» на телефоне под тем же аккаунтом. В карточке
                звонка нажмите «Открыть помощника», затем «Подключить ИИ».
                На телефон передаётся только последняя подсказка.
              </p>
            )}
            <Textarea
              label="Сценарий разговора"
              ariaLabel="Сценарий разговора"
              help="Опишите цель, обязательные вопросы и ответы на возражения. Помощник будет предлагать по одному следующему шагу."
              value={script}
              onChange={setScript}
              maxLength={4000}
              rows={5}
              inputClassName="min-w-0 resize-y"
              noMargin
              fullWidth
              required
              error={!script.trim()}
            />
            <div className="-mt-2 flex flex-wrap items-center justify-between gap-2">
              <span className="card-muted text-sm">
                {script.trim() ? script.length + ' / 4000' : 'Введите сценарий'}
              </span>
              <AppButton
                variant="secondary"
                size="sm"
                onClick={saveScript}
                disabled={!script.trim() || script === savedScript}
              >
                Сохранить в браузере
              </AppButton>
            </div>
            <p className="card-meta text-sm">
              Предупредите собеседника, что ИИ анализирует разговор. Помощник
              отправляет фрагменты речи, текст и сценарий выбранным ИИ-сервисам.
              Расходы учитываются по тарифу.
            </p>
            <AppButton
              className="gap-2"
              onClick={start}
              disabled={!script.trim()}
            >
              <FontAwesomeIcon icon={faMicrophone} />
              Включить помощника <AiBadge />
            </AppButton>
          </SurfaceCard>
        )}

        {active && (
          <>
            <SurfaceCard
              className="flex flex-col gap-3"
              paddingClassName="p-4 tablet:p-6"
            >
              <div className="card-meta flex items-center gap-2 text-sm">
                <FontAwesomeIcon className="text-general" icon={faMicrophone} />
                {phase === 'starting' && 'Разрешите доступ к звуку…'}
                {phase === 'finishing' &&
                  'Микрофон выключен. Распознаю последние фразы…'}
                {phase === 'listening' &&
                  (withTab ? 'Слушаю микрофон и вкладку' : 'Слушаю микрофон')}
              </div>
              {phase === 'listening' && progress.sharing && (
                <p className="card-meta text-sm" role="status">
                  {progress.sharing === 'starting'
                    ? 'Включаю передачу на Android…'
                    : progress.sharing === 'on'
                      ? 'Передача подсказок на Android включена'
                      : 'Передача на Android прервалась. Подсказки доступны здесь.'}
                </p>
              )}
              {phase === 'listening' && (
                <div className="flex items-start gap-3" aria-live="polite">
                  <FontAwesomeIcon
                    className="mt-1 text-xl text-general"
                    icon={faLightbulb}
                  />
                  <p className="text-xl font-semibold leading-snug [overflow-wrap:anywhere] tablet:text-2xl">
                    {tip ||
                      (advising
                        ? 'Готовлю подсказку…'
                        : 'Жду следующую реплику…')}
                  </p>
                </div>
              )}
            </SurfaceCard>
            {phase !== 'starting' && (
              <div>
                <div className="mb-2 flex flex-wrap items-center justify-between gap-1">
                  <h3 className="card-title">Расшифровка</h3>
                  <span className="card-muted text-sm">
                    {recognizing
                      ? 'Распознаю речь…'
                      : advising && tip
                        ? 'Обновляю подсказку…'
                        : ''}
                  </span>
                </div>
                <Transcript text={transcript} />
              </div>
            )}
          </>
        )}

        {phase === 'done' && (
          <SurfaceCard
            className="flex flex-col gap-4"
            paddingClassName="p-4 tablet:p-6"
          >
            <Textarea
              label="Расшифровка разговора"
              ariaLabel="Расшифровка разговора"
              value={transcript}
              onChange={(value) =>
                setProgress({ ...progress, transcript: value })
              }
              rows={9}
              disabled={drafting}
              noMargin
              fullWidth
              error={tooLong}
              inputClassName="min-w-0 resize-y"
            />
            {tooLong ? (
              <Notice tone="warning" role="alert">
                Для черновика сократите расшифровку до 12 000 символов. Сейчас{' '}
                {transcript.length}.
              </Notice>
            ) : (
              <p className="card-meta text-sm">
                Проверьте текст. Заявку можно будет отредактировать перед
                сохранением.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <AppButton
                onClick={openDraft}
                aria-busy={drafting}
                disabled={
                  drafting ||
                  !transcript.trim() ||
                  tooLong ||
                  !modals.event?.create
                }
                className="gap-2"
              >
                {drafting ? 'Готовлю черновик…' : 'Подготовить заявку'}{' '}
                <AiBadge />
              </AppButton>
              <AppButton
                variant="secondary"
                disabled={drafting}
                onClick={start}
                className="gap-2"
              >
                Продолжить <AiBadge />
              </AppButton>
              <AppButton
                variant="ghost"
                disabled={drafting}
                onClick={() => discard(false)}
              >
                Новый разговор
              </AppButton>
            </div>
          </SurfaceCard>
        )}
      </div>
    </section>
  )
}
