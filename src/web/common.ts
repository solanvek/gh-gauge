const dateOptions = { month: "short", day: "numeric" } as const;
const shortDate = new Intl.DateTimeFormat("en-US", dateOptions);
const fullDate = new Intl.DateTimeFormat("en-US", { ...dateOptions, year: "numeric" });

export function formatDate(date: string, year = false) {
  return (year ? fullDate : shortDate).format(new Date(`${date}T12:00:00`));
}

export const num = (value: number) => value.toLocaleString("en-US", { maximumFractionDigits: 1 });
