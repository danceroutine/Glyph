import { css, tokens } from '#code-oss/ui/design-system/index.ts';

export const configurationStyles = {
  header: css({
    display: 'flex',
    alignItems: 'start',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 14,
    marginBottom: 20,
    '& h2': { margin: 0, fontSize: 22, fontWeight: tokens.font.weight.semibold },
    '& p': { margin: '5px 0 0', color: tokens.text.muted, lineHeight: 1.5 },
  }),
  card: css({
    border: tokens.border.default,
    borderRadius: tokens.card.radius,
    padding: 18,
    margin: '0 0 16px',
    '& h3': { margin: '0 0 6px', fontSize: 14, fontWeight: tokens.font.weight.semibold },
    '& p': { margin: '6px 0', color: tokens.text.muted, lineHeight: 1.5, overflowWrap: 'anywhere' },
  }),
  form: css({
    display: 'grid',
    gap: 14,
    margin: '16px 0 0',
    '& label': { display: 'grid', gap: 6, minWidth: 0 },
  }),
  control: css({
    boxSizing: 'border-box',
    minWidth: 0,
    minHeight: 32,
    padding: '6px 9px',
    color: tokens.input.foreground,
    background: tokens.input.background,
    border: tokens.input.strongBorder,
    borderRadius: tokens.input.radius,
    font: 'inherit',
    '&:focus-visible': { outline: tokens.focus.ring, outlineOffset: 2 },
  }),
  actions: css({ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginTop: 4 }),
  groupHeading: css({ fontSize: 13, fontWeight: tokens.font.weight.semibold, margin: '24px 0 8px' }),
};
