import { Link } from 'react-router-dom'
import { labelPath } from '../../routes/paths'
import { labelviewOrigin } from '../../config/labelview'

export function LabelValue({
  value,
  issuer,
  displayName,
  className,
}: {
  issuer: string
  value: string
  displayName?: string
  className?: string
}) {
  const text = displayName ?? <code>{value}</code>
  const title = displayName ? `Raw label: ${value}` : undefined
  if (labelviewOrigin())
    return (
      <Link to={labelPath(issuer, value)} className={`${className ?? ''} hover:underline`} title={title}>
        {text}
      </Link>
    )
  return (
    <span className={className} title={title}>
      {text}
    </span>
  )
}
