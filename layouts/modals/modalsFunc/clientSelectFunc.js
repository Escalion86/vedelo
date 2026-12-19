import CardListSearch from '@components/CardListSearch'
import CabinetIcon from '@components/CabinetIcon'
import formatRecordPhone from '../../cards/RecordPhone'
import styles from './RecordDetails.module.css'
import details from './ContactDetails.module.css'
import getPersonFullName from '@helpers/getPersonFullName'
import {
  formatPhoneWithPlus,
  getInitialClientPhone,
  getPhoneDigits,
} from '@helpers/phoneUi'
import { modalsFuncAtom } from '@state/atoms'
import { useRef, useState } from 'react'
import { useAtomValue } from 'jotai'
import { useClientsQuery } from '@helpers/useClientsQuery'

const clientSelectFunc = (onSelect, title = 'Выбор клиента', options = {}) => {
  const { clientTypes, excludeIds = [], returnClient = false } = options
  const excluded = new Set(excludeIds.filter(Boolean).map(String))
  const ClientSelectModal = ({ closeModal }) => {
    const { data: clients = [] } = useClientsQuery()
    const modalsFunc = useAtomValue(modalsFuncAtom)
    const [search, setSearch] = useState('')
    const picked = useRef(false)
    const [alreadySelected, setAlreadySelected] = useState(false)

    const handlePasteSearch = async () => {
      try {
        const text = await navigator.clipboard.readText()
        setSearch(String(text ?? '').trim())
      } catch {
        // Браузер сам показывает запрос доступа к буферу обмена.
      }
    }

    const filteredClients = clients
      .filter((client) => {
        if (excluded.has(String(client._id))) return false
        if (Array.isArray(clientTypes) && clientTypes.length > 0) {
          if (!clientTypes.includes(client.clientType ?? 'none')) return false
        }
        if (!search.trim()) return true
        const text = search.trim().toLowerCase()
        const matchesText = [
          client.firstName,
          client.secondName,
          client.thirdName,
          formatPhoneWithPlus(client.phone),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
          .includes(text)
        const searchDigits = getPhoneDigits(search)
        const matchesPhone =
          searchDigits.length > 0 &&
          getPhoneDigits(client.phone).includes(searchDigits)

        return matchesText || matchesPhone
      })
      .sort((a, b) => (a.firstName ?? '').localeCompare(b.firstName ?? ''))

    const onPick = (client) => {
      if (picked.current) return
      if (excluded.has(String(client._id))) {
        setAlreadySelected(true)
        return
      }
      picked.current = true
      onSelect?.(returnClient ? client : client._id)
      closeModal()
    }

    const createClient = options.createClient ?? modalsFunc.client?.add
    const addTitle = options.createClient
      ? 'Создать нового коллегу'
      : 'Создать нового клиента'
    return (
      <div className={`${styles.view} h-full`}>
        <div className={details.search}>
          <CardListSearch
            label="Поиск клиента"
            value={search}
            onChange={setSearch}
            placeholder="Имя или телефон"
          >
            <button
              type="button"
              onClick={handlePasteSearch}
              title="Вставить из буфера обмена"
              aria-label="Вставить из буфера обмена в поиск клиента"
            >
              <CabinetIcon name="paste" size={18} />
            </button>
          </CardListSearch>
          {createClient && (
            <button
              type="button"
              title={addTitle}
              aria-label={addTitle}
              onClick={() =>
                createClient(
                  (created) => {
                    if (created?._id) onPick(created)
                  },
                  { initialPhone: getInitialClientPhone(search) }
                )
              }
            >
              <CabinetIcon name="add" size={21} />
            </button>
          )}
        </div>
        {alreadySelected && (
          <p role="status" className={styles.muted}>Этот клиент уже выбран</p>
        )}
        {filteredClients.length === 0 ? (
          <p className={styles.muted}>Клиенты не найдены</p>
        ) : (
          <div className={`${details.links} ${details.picker}`}>
            {filteredClients.map((client) => (
              <button
                type="button"
                key={client._id}
                className={details.link}
                onClick={() => onPick(client)}
              >
                <CabinetIcon name="user" size={19} />
                <span>
                  {getPersonFullName(client, { fallback: 'Без имени' })}
                  <small>
                    {formatRecordPhone(formatPhoneWithPlus(client.phone)) ||
                      'Телефон не указан'}
                  </small>
                </span>
                <CabinetIcon name="next" size={16} />
              </button>
            ))}
          </div>
        )}
      </div>
    )
  }

  return {
    title,
    closeButtonName: 'Закрыть',
    Children: ClientSelectModal,
  }
}

export default clientSelectFunc
