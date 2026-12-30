import { useState } from 'react'
import { moveCar, type CarDetail } from '../api/cars.ts'
import { save } from '../api/data.ts'
import { DateField, MoneyField, SelectField } from '../components/fields.tsx'
import { Form, SubmitButton } from '../components/Form.tsx'
import { Sheet } from '../components/Sheet.tsx'
import { useToast } from '../components/toast.ts'
import { STAGES, movesFrom, type Stage } from '../domain/stages.ts'
import { today } from '../format/date.ts'

interface MoveSheetProps {
  car: CarDetail
  title: string
  submitLabel: string
  /** The stage to move to. Without it, the sheet asks. */
  to?: Stage
  onClose: () => void
}

/** Move a car to another stage on a date, with what the new stage needs. */
export function MoveSheet({ car, title, submitLabel, to, onClose }: MoveSheetProps) {
  const showToast = useToast()
  const [stage, setStage] = useState<Stage | null>(to ?? null)
  const [date, setDate] = useState<string | null>(today())
  const [purchasePrice, setPurchasePrice] = useState<number | null>(null)
  const [askingPrice, setAskingPrice] = useState<number | null>(car.asking_price_cents)
  const [lostPrice, setLostPrice] = useState<number | null>(null)

  const winning = car.stage === 'bidding' && stage !== null && stage !== 'lost'

  async function submit() {
    if (stage === null) return
    await save(() =>
      moveCar(car.id, {
        stage,
        date,
        ...(winning && { purchase_price_cents: purchasePrice }),
        ...(stage === 'listed' && { asking_price_cents: askingPrice }),
        ...(stage === 'lost' && { lost_sold_for_cents: lostPrice }),
      }),
    )
    onClose()
    showToast(`Moved to ${STAGES[stage].toLowerCase()}`)
  }

  return (
    <Sheet title={title} onClose={onClose}>
      <Form onSubmit={submit}>
        {to === undefined && (
          <SelectField
            label="Move to"
            name="stage"
            value={stage}
            onChange={setStage}
            options={movesFrom(car.stage).map((value) => ({
              value,
              label: STAGES[value],
            }))}
            required
          />
        )}
        {winning && (
          <MoneyField
            label="Winning bid"
            name="purchase_price_cents"
            hint="Without fees. Add those as expenses."
            value={purchasePrice}
            onChange={setPurchasePrice}
            required
          />
        )}
        {stage === 'listed' && (
          <MoneyField
            label="Asking price"
            name="asking_price_cents"
            value={askingPrice}
            onChange={setAskingPrice}
          />
        )}
        {stage === 'lost' && (
          <MoneyField
            label="What it sold for"
            name="lost_sold_for_cents"
            hint="If you know the winning bid"
            value={lostPrice}
            onChange={setLostPrice}
          />
        )}
        <DateField
          label={winning ? 'Date won' : 'Date'}
          name="date"
          value={date}
          onChange={setDate}
          required
        />
        <SubmitButton>{submitLabel}</SubmitButton>
      </Form>
    </Sheet>
  )
}
