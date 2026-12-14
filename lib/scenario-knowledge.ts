/** Public scenario metadata only. Inventory and prices come from Duffel tools. */
export const SCENARIO_KNOWLEDGE = {
  timeZone: 'America/New_York',
  testOnly: true,
  categories: ['flight', 'stay', 'car'],
  testLocationDisclosure: 'Hotels and cars use Duffel special test locations, not real destination inventory.',
} as const;
export function getScenarioKnowledge() { return SCENARIO_KNOWLEDGE; }
