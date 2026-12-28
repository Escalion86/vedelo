import EventsContent from './EventsContent'
import createDeferredSection from './createDeferredSection'
import AttentionContent from './AttentionContent'
import TasksContent from './TasksContent'
import ClientsContent from './ClientsContent'
import CallsContent from './CallsContent'
import TransactionsContent from './TransactionsContent'
import SettingsContent from './SettingsContent'
import DocumentsContent from './DocumentsContent'
import ProposalsContent from './ProposalsContent'
import ListsContent from './ListsContent'
import NotificationsContent from './NotificationsContent'
import ReferralsContent from './ReferralsContent'
import StatisticsContent from './StatisticsContent'
import ServicesContent, { ServiceHeaderAction } from './ServicesContent'
import UsersContent from './UsersContent'
import ProfileContent from './ProfileContent'
import SectionsContent from './SectionsContent'
import TariffSelectContent from './TariffSelectContent'
import HistoryContent from './HistoryContent'
import ClientReviewsContent from './ClientReviewsContent'
import ReviewPageSettingsContent from './ReviewPageSettingsContent'
import FeedbackContent from './FeedbackContent'
import BillingHistoryContent from './BillingHistoryContent'
const RadistRequestsContent = createDeferredSection('radist-requests', () => import('./RadistRequestsContent'))
const PromoCodesContent = createDeferredSection('promo-codes', () => import('./PromoCodesContent'))
const DevContent = createDeferredSection('dev', () => import('./DevContent'))
const IntegrationsContent = createDeferredSection('integrations', () => import('./IntegrationsContent'))
const ImportExportContent = createDeferredSection('import', () => import('./ImportExportContent'))
const SiteReferralSettingsContent = createDeferredSection('site-referrals', () => import('./SiteReferralSettingsContent'))
const AiUsageAdminContent = createDeferredSection('ai-usage', () => import('./AiUsageAdminContent'))
const RegistrationTrialSettingsContent = createDeferredSection('registration-trial', () => import('./RegistrationTrialSettingsContent'))
const SiteContactsSettingsContent = createDeferredSection('site-contacts', () => import('./SiteContactsSettingsContent'))
const SiteBillingProviderContent = createDeferredSection('site-billing-provider', () => import('./SiteBillingProviderContent'))
const PhoneAuthSettingsContent = createDeferredSection('phone-auth', () => import('./PhoneAuthSettingsContent'))
const SiteNewsContent = createDeferredSection('site-news', () => import('./SiteNewsContent'))
const TariffsContent = createDeferredSection('tariffs', () => import('./TariffsContent'))
const BillingOperationsContent = createDeferredSection('billing-operations', () => import('./BillingOperationsContent'))
const ServiceAnalyticsContent = createDeferredSection('service-analytics', () => import('./ServiceAnalyticsContent'))
const LearningContent = createDeferredSection('learning', () => import('./LearningContent'))

const UpcomingEventsContent = (props) => (
  <EventsContent filter="upcoming" {...props} />
)
const PastEventsContent = (props) => <EventsContent filter="past" {...props} />

export const CONTENTS = Object.freeze({
  menu: { Component: SectionsContent, name: 'Меню' },
  'radist-requests': { Component: RadistRequestsContent, name: 'Администрирование / Заявки Радиста' },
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
    name: 'Коммерческие предложения',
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
