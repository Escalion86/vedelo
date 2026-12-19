import cn from 'classnames'
import InputWrapper from './InputWrapper'
import { useMemo } from 'react'
import NativeSelect from './NativeSelect'

const ComboBox = ({
  label,
  help,
  defaultValue,
  value,
  onChange,
  placeholder,
  items,
  disabled = false,
  labelClassName,
  selectClassName,
  wrapperClassName,
  className,
  hidden,
  paddingX = true,
  paddingY = 'small',
  fullWidth,
  activePlaceholder,
  noMargin,
  smallMargin,
  error,
  required,
  postfix,
  postfixClassName,
}) => {
  const preparedItems = useMemo(
    () =>
      items.length > 0 && typeof items[0] === 'object'
        ? items
        : items.map((value) => ({ name: value, value })),
    [items]
  )
  const defaultItem = useMemo(
    () =>
      defaultValue
        ? preparedItems.find((item) => item.value === defaultValue)
        : undefined,
    [preparedItems, defaultValue]
  )

  return (
    <InputWrapper
      label={label}
      help={help}
      labelClassName={labelClassName}
      wrapperClassName={wrapperClassName}
      hidden={hidden}
      className={className}
      disabled={disabled}
      paddingX={paddingX}
      paddingY={paddingY}
      fullWidth={fullWidth}
      noMargin={noMargin}
      smallMargin={smallMargin}
      error={error}
      required={required}
      value={value}
      postfix={postfix}
      insetPostfix={Boolean(postfix)}
      postfixClassName={postfixClassName}
    >
      <NativeSelect
        wrapperClassName={cn('flex flex-1 max-w-full', postfix && 'min-w-0')}
        className={cn(
          'h-7 max-w-full flex-1 cursor-pointer bg-transparent px-1 outline-none',
          (
            defaultValue !== undefined && !value
              ? defaultValue === null || defaultValue === ''
              : value === null || value === undefined || value === ''
          )
            ? 'text-[var(--cabinet-muted)]'
            : 'text-black',
          selectClassName
        )}
        onChange={(e) =>
          !disabled &&
          onChange &&
          onChange(e.target.value === '' ? null : e.target.value)
        }
        defaultValue={defaultItem ? defaultValue : undefined}
        value={defaultValue ? undefined : (value ?? '')}
        style={{
          WebkitAppearance: 'none',
          MozAppearance: 'none',
          appearance: 'none',
        }}
        aria-label={label}
      >
        {placeholder && (
          <option
            className="text-[var(--cabinet-muted)] truncate"
            disabled={!activePlaceholder}
            value=""
          >
            {placeholder}
          </option>
        )}
        {preparedItems.map((item, index) => (
          <option
            className="cursor-pointer truncate text-black"
            key={item.value}
            value={item.value}
          >
            {item.name}
          </option>
        ))}
      </NativeSelect>
    </InputWrapper>
  )
}

export default ComboBox
