import { useState } from 'react'
import { moveCar, type CarDetail } from '../api/cars.ts'
import { save, type Loaded } from '../api/data.ts'
import { DateField, MoneyField, SelectField } from '../components/fields.tsx'
import { Form, SubmitButton } from '../components/Form.tsx'
import { useOwnClose } from '../components/own-sheet.ts'
import { Sheet } from '../components/Sheet.tsx'
import { SheetForm } from '../components/States.tsx'
import { useToast } from '../components/toast.ts'
import { STAGES, movesFrom, type Stage } from '../domain/stages.ts'
import { today } from '../format/date.ts'

interface MoveFormProps {
  car: CarDetail
  submitLabel: string
  /** The stage to move to. Without it, the sheet asks. */
  to?: Stage
  onClose: () => void
}

interface MoveSheetProps extends Omit<MoveFormProps, 'car'> {
  loaded: Loaded<CarDetail>
  /** The stage the car was in when the sheet was opened. */
  from: Stage
  title: string
}

/** Move a car to another stage on a date, with what the new stage needs. */
export function MoveSheet({ loaded, from, title, onClose, ...rest }: MoveSheetProps) {
  return (
    <Sheet title={title} onClose={onClose}>
      <SheetForm
        result={loaded}
        find={(car) => (car.stage === from ? car : undefined)}
        gone="This car is in another stage now. Close this to see its next step."
      >
        {(car) => <MoveForm car={car} onClose={onClose} {...rest} />}
      </SheetForm>
    </Sheet>
  )
}

function MoveForm({ car, submitLabel, to, onClose }: MoveFormProps) {
  const showToast = useToast()
  const close = useOwnClose(onClose)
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
    close()
    showToast(`Moved to ${STAGES[stage].toLowerCase()}`)
  }

  return (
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
  )
}
