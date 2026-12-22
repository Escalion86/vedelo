const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { startHarness } = require('./periodPickerHarness.cjs')

const entry = `
import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Provider,createStore} from 'jotai';
import {modalsFuncAtom} from '@state/atoms';
import ImportantNoteEditor from './layouts/modals/modalsFunc/ImportantNoteEditor';
import VerificationBlock from './app/login/VerificationBlock';
import OperationRow from './layouts/modals/modalsFunc/EventOperationRow';
import {MonthMoney} from './layouts/content/StatisticsMonthSummary';
import IntegrationDirectory,{IntegrationSection} from './layouts/content/IntegrationDirectory';
const store=createStore();
window.callbacks=[];
function App(){
 const [value,setValue]=useState(''),[modal,setModal]=useState(null);
 const [verification,setVerification]=useState({callId:'synthetic-call',authPhone:'89001234567',smsReady:true});
 store.set(modalsFuncAtom,{add:setModal});
 const Guide=()=> <p>Проверочная инструкция до последней строки</p>;
 const Children=modal?.Children;
 return <Provider store={store}>
  <main style={{maxWidth:1100,margin:'0 auto',padding:12}}>
   <section aria-label="Заметка"><ImportantNoteEditor value={value} onChange={setValue} locked={false}/></section>
   <VerificationBlock flow="register" phone="79000000000" verifyState={verification} setVerifyState={setVerification}
    primaryMethod="call" sendSmsFallback={args=>{window.callbacks.push({flow:args.flow,phone:args.phone});args.setVerifyState(old=>({...old,smsRequested:true,smsCode:''}));}}
    checkSmsCode={args=>{window.callbacks.push({flow:args.flow,phone:args.phone,code:args.code});args.setVerifyState(old=>({...old,verified:true}));}}/>
   <ul aria-label="Операции"><OperationRow transaction={{type:'income',amount:12000,paymentMethod:'obligation',category:'deposit',allocatedFromAmount:24000,date:'2026-12-22T12:00:00Z',comment:'Записанная операция'}}/></ul>
   <MonthMoney summary={{totalIncome:12000,totalExpense:4000,profit:8000,paymentLeft:3000,forecast:10000,promisedIncome:2000,plannedExpense:1000}} expected title="Ожидаемая прибыль"/>
   <IntegrationDirectory>
    <IntegrationSection serviceId="telegram" title="Телеграм" description="Проверочная переписка" connected guide={Guide}>
     <label>Черновик подключения<input aria-label="Черновик подключения" defaultValue=""/></label>
    </IntegrationSection>
    <IntegrationSection serviceId="ai" title="ИИ" description="Анализ" warning reason="Нужна настройка" guide={Guide}><p>Настройки ИИ</p></IntegrationSection>
   </IntegrationDirectory>
  </main>
  {Children&&<section role="dialog" aria-label={modal.title}><Children/><button onClick={()=>setModal(null)}>Закрыть инструкцию</button></section>}
 </Provider>;
}
createRoot(document.getElementById('root')).render(<App/>);
`
const mocks = {
  '@state/atoms': 'import {atom} from "jotai";export const modalsFuncAtom=atom({});',
  'next/link': 'export default ({children,...props})=><a {...props}>{children}</a>',
  'next/image': 'export default ({unoptimized,...props})=><img {...props}/>',
}

test('выделенные границы: фокус заметки, ввод/подтверждение СМС, устойчивость выбранной интеграции и инструкция', { timeout: 180000 }, async () => {
  const harness = await startHarness(entry, mocks)
  try {
    for (const width of [390, 1365]) for (const dark of [false, true]) {
      const page = await harness.browser.newPage({ viewport: { width, height: 1000 }, locale: 'ru-RU' })
      const errors = []
      page.on('pageerror', error => errors.push(error.message))
      page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
      await page.route('**/*', route => route.request().url().startsWith(harness.origin) ? route.continue() : route.abort())
      try {
        await page.goto(harness.origin)
        await page.evaluate(dark => document.body.classList.toggle('theme-dark', dark), dark)
        await page.getByRole('button', { name: 'Добавить важное' }).click()
        const note = page.getByRole('textbox', { name: 'Важно', exact: true })
        assert.equal(await note.evaluate(element => element === document.activeElement), true)
        await note.fill('Вход со двора\nКод 12')
        await page.getByRole('button', { name: 'Убрать важное' }).click()
        const add = page.getByRole('button', { name: 'Добавить важное' })
        assert.equal(await add.evaluate(element => element === document.activeElement), true)
        await add.press('Enter')
        assert.equal(await note.inputValue(), '')
        await note.fill('Вход со двора')
        assert.equal(await page.locator('a[href="tel:+79001234567"]').count(), 1)
        await page.getByRole('button', { name: 'Получить код по SMS', exact: true }).click()
        const code = page.getByRole('textbox', { name: 'Код из SMS', exact: true })
        await code.fill('1234')
        await page.getByRole('button', { name: 'Подтвердить код', exact: true }).click()
        await page.getByRole('status').getByText('Телефон подтвержден').waitFor()
        assert.deepEqual(await page.evaluate(() => window.callbacks), [
          { flow: 'register', phone: '79000000000' },
          { flow: 'register', phone: '79000000000', code: '1234' },
        ])
        const telegram = page.getByRole('button', { name: /Телеграм/ }).first()
        await telegram.click()
        const draft = page.getByRole('textbox', { name: 'Черновик подключения' })
        await draft.fill('Не потерять введённое')
        if (width === 1365) {
          await page.getByRole('searchbox', { name: 'Поиск интеграций' }).fill('несуществующий')
          assert.equal(await draft.inputValue(), 'Не потерять введённое')
          await page.getByRole('searchbox', { name: 'Поиск интеграций' }).fill('телеграм')
          assert.equal(await draft.inputValue(), 'Не потерять введённое')
        }
        await page.getByRole('button', { name: 'Как подключить', exact: true }).click()
        await page.getByRole('dialog').getByText('Проверочная инструкция до последней строки').waitFor()
        await page.getByRole('button', { name: 'Закрыть инструкцию' }).click()
        assert.equal(await draft.inputValue(), 'Не потерять введённое')
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
        await page.screenshot({ path: path.join(process.env.PERIOD_QA_DIR, 'extracted-' + width + '-' + (dark ? 'dark' : 'light') + '.png'), fullPage: true })
        assert.deepEqual(errors, [])
      } finally { await page.close() }
    }
  } finally { await harness.close() }
})
