import { COMBO_RECIPES, WEIGHTS, WEIGHT_BY_ID } from '../data/catalog';
import type {
  AreaId,
  CombineMode,
  ComboRecipeSpec,
  ComputedRig,
  CustomRigConfig,
  PhysicsTrait,
  WeightSpec,
} from '../types/game';

function clamp(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, val));
}

function safeMass(mass: number): number {
  return Number.isFinite(mass) && mass > 0 ? mass : 10;
}

/**
 * Matches a custom rig's mode and item list against named Combo Recipes in catalog.ts.
 * - `pack` mode requires `itemIds[0]` to match the carrier (`requiredIds[0]`) and all
 *   other required items to appear among the packed items (`itemIds.slice(1)`).
 * - `stack` / `link` modes match if all `requiredIds` are present (order-independent).
 */
export function matchComboRecipe(
  mode: CombineMode,
  itemIds: string[]
): ComboRecipeSpec | undefined {
  if (!itemIds || itemIds.length < 2) return undefined;

  for (const recipe of COMBO_RECIPES) {
    if (recipe.mode !== mode) continue;

    if (mode === 'pack') {
      const carrier = itemIds[0];
      const packed = itemIds.slice(1);
      if (carrier !== recipe.requiredIds[0]) continue;
      const allPackedMatch = recipe.requiredIds.slice(1).every((reqId) => packed.includes(reqId));
      if (allPackedMatch) return recipe;
    } else {
      const remaining = [...itemIds];
      let matched = true;
      for (const reqId of recipe.requiredIds) {
        const idx = remaining.indexOf(reqId);
        if (idx === -1) {
          matched = false;
          break;
        }
        remaining.splice(idx, 1);
      }
      if (matched) return recipe;
    }
  }

  return undefined;
}

export function buildComputedRigFromWeight(weight: WeightSpec): ComputedRig {
  return {
    id: weight.id,
    name: weight.name,
    isCustom: false,
    items: [weight],
    totalMassKg: safeMass(weight.massKg),
    effectiveComHeight: clamp(weight.comHeight, 0.15, 3.0),
    effectiveComOffset: clamp(weight.comOffset, -0.45, 0.45),
    effectiveInertia: clamp(weight.inertia, 0.4, 3.0),
    effectiveFlexibility: clamp(weight.flexibility, 0, 1),
    primaryTrait: weight.trait,
    bonusTraits: [],
    balanceBonusMult: 1,
    muscleBonusMult: 1,
    masteryBonusMult: 1,
    areaId: weight.areaId,
    visualScale: clamp(weight.visualScale, 0.55, 2.0),
  };
}

function collectTraits(
  primary: PhysicsTrait,
  others: PhysicsTrait[],
  includeBalancedBonus = false
): PhysicsTrait[] {
  const seen = new Set<PhysicsTrait>([primary]);
  const bonus: PhysicsTrait[] = [];
  for (const trait of others) {
    if (seen.has(trait)) continue;
    if (trait === 'balanced' && !includeBalancedBonus) continue;
    seen.add(trait);
    bonus.push(trait);
  }
  return bonus;
}

export function buildComputedRigFromCustom(
  config: CustomRigConfig,
  weightMap: Record<string, WeightSpec> = WEIGHT_BY_ID
): ComputedRig {
  const resolvedItems = config.itemIds
    .map((id) => weightMap[id])
    .filter((w): w is WeightSpec => Boolean(w));

  const fallback = weightMap['iron_dumbbell'] ?? WEIGHTS[0];
  const items = resolvedItems.length > 0 ? resolvedItems : [fallback];

  if (items.length === 1) {
    const single = buildComputedRigFromWeight(items[0]);
    return {
      ...single,
      id: config.id,
      name: config.name || single.name,
      isCustom: true,
      mode: config.mode,
    };
  }

  const resolvedIds = items.map((w) => w.id);
  const recipe = matchComboRecipe(config.mode, resolvedIds);
  const recipeBonus = recipe ? recipe.globalMultBonus : 0;
  const maxAreaId = Math.max(...items.map((w) => w.areaId)) as AreaId;
  const maxVisualScale = Math.max(...items.map((w) => w.visualScale));

  if (config.mode === 'stack') {
    const extraTiers = Math.max(0, items.length - 1);
    const rawSumMass = items.reduce((acc, w) => acc + safeMass(w.massKg), 0);
    const towerMassMult = 1 + 0.18 * extraTiers;
    const totalMassKg = rawSumMass * towerMassMult;

    const tallestComHeight = Math.max(...items.map((w) => w.comHeight));
    const addedComHeight = items
      .slice(1)
      .reduce((acc, w) => acc + Math.max(0.22, w.comHeight * 0.45), 0);
    const effectiveComHeight = clamp(tallestComHeight + addedComHeight, 0.25, 3.0);

    const weightedOffset =
      items.reduce((acc, w) => acc + w.comOffset * safeMass(w.massKg), 0) /
      Math.max(1, rawSumMass);
    const effectiveComOffset = clamp(weightedOffset, -0.45, 0.45);

    const avgInertia = items.reduce((acc, w) => acc + w.inertia, 0) / items.length;
    const effectiveInertia = clamp(avgInertia * (1 + 0.15 * extraTiers), 0.5, 3.0);

    const avgFlex = items.reduce((acc, w) => acc + w.flexibility, 0) / items.length;
    const effectiveFlexibility = clamp(avgFlex * 0.9, 0, 1);

    // Top item or heaviest item governs primary tower behavior
    const heaviest = items.reduce((best, cur) =>
      safeMass(cur.massKg) >= safeMass(best.massKg) ? cur : best
    );
    const primaryTrait = heaviest.trait;
    const bonusTraits = collectTraits(
      primaryTrait,
      items.map((w) => w.trait)
    );

    const balanceBonusMult = Number((1 + 0.22 * extraTiers + recipeBonus).toFixed(4));
    const muscleBonusMult = Number((1 + 0.14 * extraTiers + recipeBonus).toFixed(4));
    const masteryBonusMult = Number((1 + 0.28 * extraTiers + recipeBonus).toFixed(4));

    return {
      id: config.id,
      name: config.name || recipe?.name || `${items[0].name}タワー`,
      isCustom: true,
      mode: 'stack',
      items,
      totalMassKg,
      effectiveComHeight,
      effectiveComOffset,
      effectiveInertia,
      effectiveFlexibility,
      primaryTrait,
      bonusTraits,
      balanceBonusMult,
      muscleBonusMult,
      masteryBonusMult,
      recipeId: recipe?.id,
      recipeName: recipe?.name,
      areaId: maxAreaId,
      visualScale: clamp(maxVisualScale * (1 + 0.08 * extraTiers), 0.65, 2.0),
    };
  }

  if (config.mode === 'link') {
    const left = items[0];
    const right = items[items.length - 1];
    const centerItems = items.slice(1, -1);

    const mL = safeMass(left.massKg);
    const mR = safeMass(right.massKg);
    const mC = centerItems.reduce((acc, w) => acc + safeMass(w.massKg), 0);
    const rawSumMass = mL + mC + mR;
    const totalMassKg = rawSumMass * (1 + 0.1 * Math.max(0, items.length - 1));

    // True horizontal asymmetry offset from mass ratio (mR - mL) / (mR + mL)
    const endSum = mL + mR;
    const massRatio = endSum > 0 ? (mR - mL) / endSum : 0;
    const asymmetry = Math.abs(massRatio);
    const isBalancedLink = asymmetry <= 0.2;
    const isChaosRig = asymmetry >= 0.35;

    const avgItemOffset = items.reduce((acc, w) => acc + w.comOffset, 0) / items.length;
    let effectiveComOffset = isBalancedLink
      ? clamp(massRatio * 0.12 + avgItemOffset * 0.2, -0.45, 0.45)
      : clamp(massRatio * 0.38 + avgItemOffset * 0.2, -0.45, 0.45);
    if (isChaosRig && Math.abs(effectiveComOffset) < 0.14) {
      const dir = Math.sign(massRatio) || Math.sign(effectiveComOffset) || 1;
      effectiveComOffset = dir * 0.14;
    }

    const avgComHeight = items.reduce((acc, w) => acc + w.comHeight, 0) / items.length;
    const effectiveComHeight = clamp(avgComHeight * 0.92, 0.25, 2.6);

    const avgInertia = items.reduce((acc, w) => acc + w.inertia, 0) / items.length;
    const effectiveInertia = clamp(avgInertia * (1.1 + 0.2 * asymmetry), 0.5, 3.0);

    const maxFlex = Math.max(...items.map((w) => w.flexibility));
    const avgFlex = items.reduce((acc, w) => acc + w.flexibility, 0) / items.length;
    const effectiveFlexibility = isBalancedLink
      ? clamp(Math.max(0.58, maxFlex * 1.25 + 0.2), 0, 1)
      : clamp(avgFlex * 1.12 + 0.12, 0, 1);

    const heaviest = items.reduce((best, cur) =>
      safeMass(cur.massKg) >= safeMass(best.massKg) ? cur : best
    );
    const primaryTrait = heaviest.trait;
    const bonusTraits = collectTraits(
      primaryTrait,
      items.map((w) => w.trait)
    );

    const balanceBonusMult = Number(
      ((isBalancedLink ? 1.28 : 1.15 + asymmetry * 0.25) + recipeBonus).toFixed(4)
    );
    const muscleBonusMult = Number(
      ((isChaosRig ? 1.6 : 1.2 + 0.08 * Math.max(0, items.length - 1)) + recipeBonus).toFixed(4)
    );
    const masteryBonusMult = Number(
      (1 + 0.14 * Math.max(0, items.length - 1) + recipeBonus).toFixed(4)
    );

    return {
      id: config.id,
      name:
        config.name ||
        recipe?.name ||
        (isChaosRig ? `カオス${right.name}バー` : `${left.name}連結バー`),
      isCustom: true,
      mode: 'link',
      items,
      totalMassKg,
      effectiveComHeight,
      effectiveComOffset,
      effectiveInertia,
      effectiveFlexibility,
      primaryTrait,
      bonusTraits,
      balanceBonusMult,
      muscleBonusMult,
      masteryBonusMult,
      recipeId: recipe?.id,
      recipeName: recipe?.name,
      areaId: maxAreaId,
      visualScale: clamp(maxVisualScale * 1.15, 0.7, 2.0),
    };
  }

  // Pack mode: items[0] is carrier, items.slice(1) are packed legacy items
  const carrier = items[0];
  const packed = items.slice(1);
  const carrierMass = safeMass(carrier.massKg);
  const packedMass = packed.reduce(
    (acc, w) => acc + Math.max(safeMass(w.massKg), carrierMass * 0.15),
    0
  );
  const totalMassKg = carrierMass + packedMass;

  const effectiveComHeight = clamp(carrier.comHeight * (0.95 + 0.04 * packed.length), 0.25, 2.8);
  const effectiveComOffset = clamp(
    carrier.comOffset + packed.reduce((acc, w) => acc + w.comOffset * 0.22, 0),
    -0.45,
    0.45
  );
  const effectiveInertia = clamp(carrier.inertia * (1 + 0.08 * packed.length), 0.5, 3.0);
  const effectiveFlexibility = clamp(carrier.flexibility, 0, 1);

  const primaryTrait = carrier.trait;
  // Legacy items inherit their PhysicsTrait into bonusTraits!
  const bonusTraits = collectTraits(
    primaryTrait,
    packed.map((w) => w.trait),
    true
  );

  const balanceBonusMult = Number((1 + 0.15 * packed.length + recipeBonus).toFixed(4));
  const muscleBonusMult = Number((1 + 0.18 * packed.length + recipeBonus).toFixed(4));
  const masteryBonusMult = Number((1 + 0.2 * packed.length + recipeBonus).toFixed(4));

  return {
    id: config.id,
    name: config.name || recipe?.name || `${carrier.name}パック`,
    isCustom: true,
    mode: 'pack',
    items,
    totalMassKg,
    effectiveComHeight,
    effectiveComOffset,
    effectiveInertia,
    effectiveFlexibility,
    primaryTrait,
    bonusTraits,
    balanceBonusMult,
    muscleBonusMult,
    masteryBonusMult,
    recipeId: recipe?.id,
    recipeName: recipe?.name,
    areaId: maxAreaId,
    visualScale: clamp(carrier.visualScale * (1 + 0.05 * packed.length), 0.65, 2.0),
  };
}
