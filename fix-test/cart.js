// Keep this comment.
/**
 * total - Automatically generated function description.
 * @param {Array} items - items of the total function.
 * @param {number} [taxRate=0.2] - taxRate of the total function.
 * @returns {number} - The result of total.
 */
export function total(items, taxRate = 0.2) {
  let sum = 0;
  for (const item of items) sum += item.price;
  return sum * (1 + taxRate);
}

/** Written by hand: this must stay as it is. */
export function isEmpty(items) {
  return items.length === 0;
}
