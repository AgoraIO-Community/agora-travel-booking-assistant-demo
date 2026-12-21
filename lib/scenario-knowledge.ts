/** Public scenario metadata only. Inventory and prices come from Duffel tools. */
export const SCENARIO_KNOWLEDGE = {
  timeZone: 'America/New_York',
  testOnly: true,
  categories: ['flight', 'car'],
  testLocationDisclosure: 'Rental cars always use Duffel Test Drive\'s special sandbox location at coordinates -24.38, -128.32, not real destination inventory.',
} as const;
export function getScenarioKnowledge() { return SCENARIO_KNOWLEDGE; }
