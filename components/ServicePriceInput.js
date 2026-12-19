import { useState } from 'react'
import Input from './Input'
import styles from './NumberStepper.module.css'

const STEPS = [100, 500, 1000]

export default function ServicePriceInput({ label = 'Цена', ...props }) {
  const [step, setStep] = useState(STEPS[0])

  return (
    <div className={styles.price}>
      <Input
        {...props}
        label={label}
        type="number"
        min={0}
        step={step}
        postfix="₽"
        fullWidth
      />
      {!props.disabled && (
        <div className={styles.choices} role="group" aria-label="Шаг цены">
          <span>Шаг</span>
          {STEPS.map((amount) => (
            <button
              key={amount}
              type="button"
              aria-pressed={step === amount}
              onClick={() => setStep(amount)}
            >
              {amount.toLocaleString('ru-RU')} ₽
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
