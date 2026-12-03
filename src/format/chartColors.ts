export const tokenColors = ['#5b8def', '#9d7bea', '#f0a84b', '#40b891', '#ef6b73'] as const
const comparisonColors = [...tokenColors, '#526677']

export function comparisonColor(index: number) {
  return comparisonColors[index] ?? `hsl(${(index * 137.508) % 360} 53% ${index % 2 ? 43 : 57}%)`
}
