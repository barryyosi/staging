// The zero-height table row an inline comment card floats from, just below
// the line it is about (see "Inline cards" in style.css). In split view
// `side` ('left' or 'right') keeps the card over its line's half.
export default function CommentRow({
  className,
  stackIndex = 0,
  colSpan = 3,
  side = null,
  children,
  ...rest
}) {
  const classes = [
    className,
    side && `is-${side}-half`,
    stackIndex > 0 && 'is-stacked',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <tr
      className={classes}
      style={{ '--comment-stack-index': stackIndex }}
      {...rest}
    >
      <td className="comment-form-cell" colSpan={colSpan}>
        {children}
      </td>
    </tr>
  );
}
