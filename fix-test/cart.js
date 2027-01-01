// Keep this comment.
export function total(items, taxRate = 0.2) {
  let sum = 0;
  for (const item of items) sum += item.price;
  return sum * (1 + taxRate);
}

/** Written by hand: this must stay as it is. */
export function isEmpty(items) {
  return items.length === 0;
}
