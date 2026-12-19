import EventsContent from './EventsContent'
import PromoCodesContent from './PromoCodesContent'
import AttentionContent from './AttentionContent'
import TasksContent from './TasksContent'
import ClientsContent from './ClientsContent'
import CallsContent from './CallsContent'
import DevContent from './DevContent'
import TransactionsContent from './TransactionsContent'
import SettingsContent from './SettingsContent'
import IntegrationsContent from './IntegrationsContent'
import ImportExportContent from './ImportExportContent'
import DocumentsContent from './DocumentsContent'
import ProposalsContent from './ProposalsContent'
import ListsContent from './ListsContent'
import NotificationsContent from './NotificationsContent'
import ReferralsContent from './ReferralsContent'
import SiteReferralSettingsContent from './SiteReferralSettingsContent'
import AiUsageAdminContent from './AiUsageAdminContent'
import RegistrationTrialSettingsContent from './RegistrationTrialSettingsContent'
import SiteContactsSettingsContent from './SiteContactsSettingsContent'
import SiteBillingProviderContent from './SiteBillingProviderContent'
import PhoneAuthSettingsContent from './PhoneAuthSettingsContent'
import StatisticsContent from './StatisticsContent'
import ServicesContent, { ServiceHeaderAction } from './ServicesContent'
import UsersContent from './UsersContent'
import ProfileContent from './ProfileContent'
import TariffsContent from './TariffsContent'
import SectionsContent from './SectionsContent'
import SiteNewsContent from './SiteNewsContent'
import TariffSelectContent from './TariffSelectContent'
import HistoryContent from './HistoryContent'
import ClientReviewsContent from './ClientReviewsContent'
import ReviewPageSettingsContent from './ReviewPageSettingsContent'
import FeedbackContent from './FeedbackContent'
import BillingHistoryContent from './BillingHistoryContent'
import BillingOperationsContent from './BillingOperationsContent'
import ServiceAnalyticsContent from './ServiceAnalyticsContent'
import LearningContent from './LearningContent'

const UpcomingEventsContent = (props) => (
  <EventsContent filter="upcoming" {...props} />
)
const PastEventsContent = (props) => <EventsContent filter="past" {...props} />

export const CONTENTS = Object.freeze({
  menu: { Component: SectionsContent, name: 'Меню' },
  'promo-codes': { Component: PromoCodesContent, name: 'Администрирование / Промокоды' },
  'service-analytics': {
    Component: ServiceAnalyticsContent,
    name: 'Аналитика сервиса',
  },
  learning: {
    Component: LearningContent,
    name: 'Обучение',
  },
  eventsUpcoming: {
    Component: UpcomingEventsContent,
    name: 'Предстоящие мероприятия',
  },
  eventsPast: {
    Component: PastEventsContent,
    name: 'Прошедшие мероприятия',
  },
  attention: {
    Component: AttentionContent,
    name: 'Важное',
  },
  tasks: {
    Component: TasksContent,
    name: 'Задачи и события',
  },
  clients: {
    Component: ClientsContent,
    name: 'Клиенты',
  },
  calls: {
    Component: CallsContent,
    name: 'Звонки',
  },
  transactions: {
    Component: TransactionsContent,
    name: 'Транзакции',
  },
  history: {
    Component: HistoryContent,
    name: 'История действий',
  },
  'client-reviews': { Component: ClientReviewsContent, name: 'Отзывы клиентов' },
  'review-page': {
    Component: ReviewPageSettingsContent,
    name: 'Страница отзывов',
  },
  feedback: {
    Component: FeedbackContent,
    name: 'Обратная связь',
  },
  events: {
    Component: UpcomingEventsContent,
    name: 'Мероприятия',
  },
  dev: {
    Component: DevContent,
    name: 'Разработчик',
  },
  settings: {
    Component: SettingsContent,
    name: 'Настройки',
  },
  integrations: {
    Component: IntegrationsContent,
    name: 'Интеграции',
  },
  import: {
    Component: ImportExportContent,
    name: 'Импорт и экспорт',
  },
  documents: {
    Component: DocumentsContent,
    name: 'Документы',
  },
  proposals: {
    Component: ProposalsContent,
    name: 'Коммерческие предложения (beta)',
  },
  lists: {
    Component: ListsContent,
    name: 'Списки',
  },
  notifications: {
    Component: NotificationsContent,
    name: 'Уведомления',
  },
  referrals: {
    Component: ReferralsContent,
    name: 'Реферальная система',
  },
  'site-referrals': {
    Component: SiteReferralSettingsContent,
    name: 'Администрирование / Реферальная система',
  },
  'ai-usage': {
    Component: AiUsageAdminContent,
    name: 'Администрирование / ИИ и расходы',
  },
  'registration-trial': {
    Component: RegistrationTrialSettingsContent,
    name: 'Администрирование / Пробный тариф',
  },
  'site-contacts': {
    Component: SiteContactsSettingsContent,
    name: 'Администрирование / Контакты',
  },
  'site-billing-provider': {
    Component: SiteBillingProviderContent,
    name: 'Администрирование / Оплата Ведело',
  },
  'phone-auth': {
    Component: PhoneAuthSettingsContent,
    name: 'Администрирование / Авторизация',
  },
  'site-news': {
    Component: SiteNewsContent,
    name: 'Администрирование / Новости платформы',
  },
  tariffs: {
    Component: TariffsContent,
    name: 'Тарифы',
  },
  'tariff-select': {
    Component: TariffSelectContent,
    name: 'Выбор тарифа',
  },
  'billing-history': {
    Component: BillingHistoryContent,
    name: 'Тариф и баланс',
  },
  'billing-operations': {
    Component: BillingOperationsContent,
    name: 'Администрирование / Все операции',
  },
  services: {
    Component: ServicesContent,
    HeaderAction: ServiceHeaderAction,
    name: 'Мои услуги',
  },
  statistics: {
    Component: StatisticsContent,
    name: 'Статистика',
  },
  users: {
    Component: UsersContent,
    name: 'Пользователи',
  },
  profile: {
    Component: ProfileContent,
    name: 'Личный профиль',
  },
  questionnaire: {
    Component: ProfileContent,
    name: 'Профиль',
  },
})
