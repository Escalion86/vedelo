import ContactsIconsButtons from '@components/ContactsIconsButtons'
import DropDown from '@components/DropDown'
import styles from './RecordCard.module.css'

export default function CardContacts({ client, avitoEventId }) {
  return (
    <div
      className={styles.contacts}
      onClick={(event) => event.stopPropagation()}
    >
      <ContactsIconsButtons
        user={client}
        showChat
        avitoEventId={avitoEventId}
        compactButtons
        cabinetIcons
        className={styles.channels}
      />
      <DropDown
        renderInPortal
        placement="right"
        className={styles.overflow}
        menuClassName={styles.contactMenu}
        trigger={
          <button
            type="button"
            className={styles.more}
            aria-label="Все способы связи"
          >
            <span aria-hidden="true">•••</span>
          </button>
        }
      >
        <ContactsIconsButtons
          user={client}
          showChat
          avitoEventId={avitoEventId}
          compactButtons
          cabinetIcons
          className={styles.allChannels}
        />
      </DropDown>
    </div>
  )
}
