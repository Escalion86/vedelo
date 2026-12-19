import { useEffect, useMemo, useState } from 'react'
import AppButton from '@components/AppButton'
import EventSelectList from '@components/EventSelectList'
import LoadingSpinner from '@components/LoadingSpinner'
import Notice from '@components/Notice'
import { useEventsQuery } from '@helpers/useEventsQuery'
import useWorkItemTerminology from '@helpers/useWorkItemTerminology'

const selectEventsFunc = (
  state,
  filterRules,
  onConfirm,
  exceptedIds,
  acceptedIds,
  maxEvents,
  canSelectNone = true,
  title,
  showCountNumber,
  selectionHint
) => {
  const initialIds = Array.isArray(state)
    ? state.filter((id) => typeof id === 'string' && id)
    : []
  const single = maxEvents === 1

  const SelectEventsModal = ({
    closeModal,
    setOnConfirmFunc,
    setDisableConfirm,
    setTitle,
  }) => {
    const terms = useWorkItemTerminology()
    const { data, isLoading, isError, refetch } = useEventsQuery({
      scope: 'all',
    })
    const [selected, setSelected] = useState(initialIds)
    const [showLimit, setShowLimit] = useState(false)

    const events = useMemo(
      () =>
        (data?.data ?? []).filter(
          (event) =>
            !exceptedIds?.includes(event._id) &&
            (!acceptedIds || acceptedIds.includes(event._id)) &&
            (typeof filterRules !== 'function' || filterRules(event))
        ),
      [data]
    )

    useEffect(() => {
      if (!title) {
        setTitle(`Выбор ${single ? terms.genitive : terms.pluralGenitive}`)
      }
    }, [setTitle, terms])

    const selectionUnavailable = single && selected.length > 0 &&
      !events.some((event) => event._id === selected[0])
    const disabled = isLoading || (isError && !data) || selectionUnavailable ||
      (!canSelectNone && selected.length === 0)

    useEffect(() => {
      setDisableConfirm(disabled)
      setOnConfirmFunc(() => {
        if (disabled) return
        onConfirm(selected)
        closeModal()
      })
    }, [disabled, selected, closeModal, setDisableConfirm, setOnConfirmFunc])

    const toggle = (id) => {
      setShowLimit(false)
      if (selected.includes(id)) {
        setSelected(selected.filter((item) => item !== id))
      } else if (single) {
        setSelected([id])
      } else if (maxEvents && selected.length >= maxEvents) {
        setShowLimit(true)
      } else {
        setSelected([...selected, id])
      }
    }

    if (isLoading)
      return <LoadingSpinner text={`Загрузка ${terms.pluralGenitive}`} />
    if (isError && !data) {
      return (
        <Notice tone="error" role="alert">
          Не удалось загрузить список {terms.pluralGenitive}
          <AppButton
            variant="secondary"
            className="ml-2"
            onClick={() => refetch()}
          >
            Повторить
          </AppButton>
        </Notice>
      )
    }

    return (
      <div className="tablet:h-[min(65dvh,42rem)] flex h-full min-h-0 flex-col gap-2">
        {selectionUnavailable ? (
          <Notice tone="warning" role="status">
            Выбор больше недоступен. Выберите другую запись.
          </Notice>
        ) : selectionHint ? (
          <p className="text-sm leading-5 text-[var(--cabinet-muted)]">{selectionHint}</p>
        ) : null}
        <EventSelectList
          events={events}
          initialIds={initialIds}
          selected={selected}
          onToggle={toggle}
          showCountNumber={showCountNumber}
          terms={terms}
        />
        {!single && (
          <div className="text-sm text-gray-700" role="status">
            Выбрано {selected.length}
            {maxEvents ? ` из ${maxEvents}` : ''}
          </div>
        )}
        {showLimit && (
          <Notice tone="warning" role="status">
            Можно выбрать не больше {maxEvents} {terms.pluralGenitive}
          </Notice>
        )}
      </div>
    )
  }

  return {
    title,
    confirmButtonName: 'Применить',
    declineButtonShow: false,
    closeButtonName: 'Отмена',
    Children: SelectEventsModal,
  }
}

export default selectEventsFunc
