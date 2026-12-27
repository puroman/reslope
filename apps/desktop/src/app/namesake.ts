/** Whether the end of an address tells it from the others sooner than its start does. The strip then cuts off the start. */
export function differsAtEnd(address: string, others: string[]) {
  const alike = (one: string, other: string) => { let n = 0; while (n < one.length && one[n] === other[n]) n++; return n; };
  const back = (text: string) => [...text].reverse().join("");
  return Math.max(...others.map(other => alike(back(address), back(other)))) < Math.max(...others.map(other => alike(address, other)));
}
