/** The element an index must have: the arithmetic that chose it guarantees it, and a wrong one fails loudly. */
export function at<T>(list: ArrayLike<T>, index: number): T {
  const value = list[index];
  if (value === undefined) throw new RangeError(`no element ${index} of ${list.length}`);
  return value;
}
