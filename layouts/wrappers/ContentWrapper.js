import SideBar from '@layouts/SideBar'

const ContentWrapper = ({ children, page, calendar, selectedDate }) => (
  <>
    <SideBar page={page} calendar={calendar} selectedDate={selectedDate} />
    <main
      className="cabinet-canvas flex min-h-0 min-w-0 flex-col"
      data-section={calendar ? 'calendar' : page}
      style={{ gridArea: 'content' }}
    >
      {children}
    </main>
  </>
)

export default ContentWrapper
