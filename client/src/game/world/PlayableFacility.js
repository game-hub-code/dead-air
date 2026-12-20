// Phase 4: one call that produces a facility that is actually playable —
// generated, populated with objectives, and validated.
//
// If placement fails for a seed, the next attempt bumps the seed instead of
// shipping an incomplete map (spec §10: "Regenerate or safely reject invalid
// placements"). Bounded, so a genuinely impossible config reports failure.

import { generateFacility, DEFAULT_GENERATION_CONFIG } from './FacilityGenerator.js';
import { planObjectives } from './FacilityObjectives.js';
import { DEFAULT_OBJECTIVE_CONFIG } from '../../../../shared/constants/gameplay.js';

export function generatePlayableFacility(userConfig = {}) {
  const { seed, objectives, maxPlacementAttempts, ...generationOverrides } = userConfig;
  const objectiveConfig = { ...DEFAULT_OBJECTIVE_CONFIG, ...(objectives ?? {}) };
  const attempts = Math.max(1, maxPlacementAttempts ?? objectiveConfig.maxPlacementAttempts);

  let lastReason = 'no attempt made';
  let lastSeed = seed;

  for (let attempt = 0; attempt < attempts; attempt++) {
    // First attempt uses the seed as given (or none, for a fresh map); later
    // attempts derive a new seed deterministically from it.
    const attemptSeed = attempt === 0 ? seed : `${seed ?? 'auto'}#${attempt}`;
    const facility = generateFacility({ ...DEFAULT_GENERATION_CONFIG, ...generationOverrides, seed: attemptSeed });
    lastSeed = facility.seed;

    if (!facility.success) {
      lastReason = `facility generation failed: ${facility.reason}`;
      continue;
    }

    const plan = planObjectives(facility, objectiveConfig);
    if (!plan.success) {
      lastReason = `objective placement failed: ${plan.reason}`;
      continue;
    }

    return {
      success: true,
      facility,
      plan,
      seed: facility.seed,
      placementAttempts: attempt + 1,
      objectiveConfig,
    };
  }

  return {
    success: false,
    seed: lastSeed,
    placementAttempts: attempts,
    reason: lastReason,
  };
}
