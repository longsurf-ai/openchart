// Purpose: Ollama tier policy: local model identities are classified by their parameter size.
import {
  TIER1,
  TIER2,
  TIER3,
  TIER4,
  TIER5,
  type ModelTiers,
} from "@openchart/models/model-tiers";

/**
 * No static table exists: the installed library is the catalog and owners pull
 * any model they want. Discovery classifies each model from the parameter size
 * the server reports, so tier selection always maps to a real installed model.
 * The tiers below are capability buckets within the catalog, from small
 * assistants to frontier-class weights.
 *
 * Unknown parameter sizes (and remote hosts without one) stay unclassified and
 * remain usable by explicit model ID.
 * @example ollamaTierNumber("7B") // 2
 */
export function ollamaTierNumber(
  parameterSize: string | undefined,
): number | undefined {
  const value = parameterSize ? Number.parseFloat(parameterSize) : Number.NaN;
  if (Number.isNaN(value) || value <= 0) return undefined;
  if (value < 4) return 1;
  if (value < 12) return 2;
  if (value < 30) return 3;
  if (value < 100) return 4;
  return 5;
}

const TIER_IDS: Record<number, string> = {
  1: TIER1,
  2: TIER2,
  3: TIER3,
  4: TIER4,
  5: TIER5,
};

/**
 * Builds a tier table from classified discovery so `classifyModels` orders the
 * menu by capability; the table itself is derived, never hard-coded.
 * @example const tiers = tierTable(models.map(({ tier, id }) => ({ tier, id })));
 */
export function tierTable(
  classified: readonly { tier: number | undefined; id: string }[],
): ModelTiers {
  const tiers: Record<string, string[]> = {};
  for (const { tier, id } of classified) {
    if (tier === undefined) continue;
    const ids = (tiers[TIER_IDS[tier]!] ??= []);
    ids.push(id);
  }
  return tiers;
}
