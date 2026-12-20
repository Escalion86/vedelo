import { textColorClassCalc } from '@helpers/calcLuminance'
import cn from 'classnames'
import { HexColorPicker } from 'react-colorful'
import DropDown from './DropDown'
import Input from './Input'
import InputWrapper from './InputWrapper'

const ColorPicker = ({
  label = '',
  value,
  onChange,
  required = false,
  labelClassName,
  className,
  disabled = false,
  error,
  fullWidth = false,
  noMargin,
  paddingX = 'small',
  paddingY = 'small',
}) => {
  return (
    <InputWrapper
      label={label}
      labelClassName={labelClassName}
      value={value}
      className={cn(fullWidth ? '' : 'w-24', className)}
      required={required}
      fullWidth={fullWidth}
      paddingX={paddingX}
      paddingY={paddingY}
      disabled={disabled}
      noMargin={noMargin}
      error={error}
    >
      <DropDown
        trigger={
          <div
            className={cn(
              'cursor-pointer flex justify-center items-center w-full h-[24px] border border-gray-200 rounded-lg mt-1',
              textColorClassCalc(value)
            )}
            style={{ backgroundColor: value }}
          >
            {value}
          </div>
        }
        className="w-full"
        turnOffAutoClose="inside"
        strategyAbsolute
      >
        <div className="flex flex-col gap-y-2 w-[200px]">
          <HexColorPicker color={value} onChange={onChange} />
          <Input
            ariaLabel="Код цвета"
            value={value}
            onChange={onChange}
            inputClassName="min-w-0"
            copyPasteButtons
            fullWidth
            noMargin
          />
        </div>
      </DropDown>
    </InputWrapper>
  )
}

export default ColorPicker
